"""
Experiment Analytics Service for Bill Snap A/B Testing.

Provides async, database-backed event recording, deduplication,
variation locking, statistical aggregation, and Pydantic response models.

Storage: PostgreSQL via SQLAlchemy async session (Supabase in production,
         aiosqlite for tests). No flat files; survives Render restarts.
"""
from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field

from app.models.experiment_event import ExperimentEvent

logger = logging.getLogger(__name__)

EXPERIMENT_ID = "bill_privacy_flow"
VALID_VARIANTS = frozenset({"control", "guided_review"})


# ---------------------------------------------------------------------------
# Pydantic response models (unchanged schema → no frontend breakage)
# ---------------------------------------------------------------------------

class VariationStats(BaseModel):
    variant: str
    name: str
    description: str
    traffic_allocation_pct: float
    enrolled_users: int
    exposures: int
    conversions: int
    conversion_rate: float
    conversion_rate_pct: float


class ComparisonMetrics(BaseModel):
    conversion_lift_pct: Optional[float] = None
    absolute_difference_pct: Optional[float] = None
    p_value: Optional[float] = None
    z_score: Optional[float] = None
    statistical_significance_pct: Optional[float] = None
    confidence_interval_95: Optional[List[float]] = None
    is_significant: bool = False
    sample_size_sufficient: bool = False
    winner: Optional[str] = None
    status_message: str


class ExperimentSummary(BaseModel):
    experiment_name: str = "Bill Privacy Flow A/B Test"
    feature_flag: str = "bill_privacy_flow"
    status: str = "running"
    hypothesis: str = (
        "Introducing a guided bill review experience will improve the percentage "
        "of users who successfully save bills compared with the existing review experience."
    )
    primary_metric: str = "Bill Saved Successfully"
    metric_event: str = "bill_saved_successfully"
    control_variation: str = "control"
    treatment_variation: str = "guided_review"
    data_source: str = "Bill Snap Backend Analytics"
    total_enrolled_users: int = 0
    total_exposures: int = 0
    total_conversions: int = 0
    last_updated: str
    variations: Dict[str, VariationStats]
    comparison: ComparisonMetrics
    time_series: List[Dict[str, Any]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Statistical engine (pure functions, no I/O)
# ---------------------------------------------------------------------------

def _calculate_two_proportion_stats(
    n_c: int, x_c: int, n_t: int, x_t: int
) -> tuple[Optional[float], Optional[float], Optional[float], Optional[List[float]], bool, Optional[str], str]:
    """
    Two-proportion z-test.

    Parameters
    ----------
    n_c : control exposures (denominator)
    x_c : control conversions
    n_t : treatment exposures (denominator)
    x_t : treatment conversions

    Returns
    -------
    (z_score, p_value, lift_pct, ci_95, is_significant, winner, status_message)
    All numeric outputs are None when data is insufficient.
    """
    if n_c < 1 or n_t < 1:
        return (
            None, None, None, None, False, None,
            "Insufficient data: Variations need at least one recorded exposure.",
        )

    p_c = x_c / n_c
    p_t = x_t / n_t

    # Lift: undefined when control CR is zero and treatment CR is also zero → 0.0
    if p_c > 0:
        lift_pct: Optional[float] = (p_t - p_c) / p_c * 100.0
    elif p_t > 0:
        lift_pct = 100.0   # treatment has conversions but control does not → infinite lift, cap
    else:
        lift_pct = 0.0

    # Sample-size guard: need ≥20 per arm AND ≥5 combined successes for valid normal approximation
    if n_c < 20 or n_t < 20 or (x_c + x_t) < 5:
        msg = (
            f"Collecting data: Sample size is still small "
            f"({n_c} control, {n_t} treatment). "
            "Statistical significance requires higher traffic."
        )
        return None, None, lift_pct, None, False, None, msg

    # Pooled proportion for the null hypothesis (p_c == p_t)
    p_pool = (x_c + x_t) / (n_c + n_t)

    if p_pool == 0.0 or p_pool == 1.0:
        return (
            0.0, 1.0, lift_pct, [0.0, 0.0], False, None,
            "No conversion variance detected between variations yet.",
        )

    se_pooled = math.sqrt(p_pool * (1 - p_pool) * (1.0 / n_c + 1.0 / n_t))
    if se_pooled == 0.0:
        return (
            0.0, 1.0, lift_pct, [0.0, 0.0], False, None,
            "Standard error is zero (all users have identical outcomes).",
        )

    z_score = (p_t - p_c) / se_pooled
    # Two-tailed p-value via complementary error function
    p_value = math.erfc(abs(z_score) / math.sqrt(2))

    diff = p_t - p_c
    # Unpooled SE for 95% CI on the difference
    se_unpooled = math.sqrt(
        (p_c * (1 - p_c) / n_c) + (p_t * (1 - p_t) / n_t)
    ) if (p_c > 0 or p_t > 0) else 0.0
    ci_margin = 1.96 * se_unpooled
    ci_95 = [round((diff - ci_margin) * 100, 2), round((diff + ci_margin) * 100, 2)]

    is_sig = p_value < 0.05
    winner: Optional[str] = None
    if is_sig:
        winner = "guided_review" if diff > 0 else "control"
        msg = (
            f"Statistically significant difference detected "
            f"(p = {p_value:.4f}, confidence > 95%). "
            f"Leading variation: {winner}."
        )
    else:
        msg = (
            f"No statistically significant difference yet "
            f"(p = {p_value:.4f}). "
            "Continue running the experiment to reach high confidence."
        )

    return z_score, p_value, lift_pct, ci_95, is_sig, winner, msg


# ---------------------------------------------------------------------------
# Database helpers
# ---------------------------------------------------------------------------

async def _get_locked_variant(
    session: AsyncSession, identity_id: str
) -> Optional[str]:
    """
    Returns the variant the identity was first exposed to (variation lock),
    or None if no exposure has been recorded yet.
    """
    result = await session.execute(
        select(ExperimentEvent.variant).where(
            ExperimentEvent.experiment_id == EXPERIMENT_ID,
            ExperimentEvent.identity_id == identity_id,
            ExperimentEvent.event_type == "exposure",
        ).limit(1)
    )
    row = result.scalar_one_or_none()
    return row  # type: ignore[return-value]


# ---------------------------------------------------------------------------
# Public API — called from the router
# ---------------------------------------------------------------------------

async def _async_record_event(
    session: AsyncSession,
    identity_id: str,
    event_type: str,
    event_name: str,
    variant: str,
) -> Dict[str, Any]:
    """
    Async implementation for recording an experiment event.
    See the public ``record_event`` wrapper below for the sync API used by legacy tests.
    """
    # (implementation unchanged)
    """(existing docstring)"""
    # implementation unchanged
    ...

# ---------------------------------------------------------------------------
# Compatibility wrappers for existing synchronous test code
# ---------------------------------------------------------------------------

def record_event_sync(
    identity_id: str,
    event_type: str,
    event_name: str,
    variant: str,
) -> Dict[str, Any]:
    """Synchronous wrapper used by legacy tests.
    Creates a temporary async session and runs the async ``record_event``
    coroutine via ``asyncio.run``.
    """
    from app.database.connection import get_session_factory

    async def _inner() -> Dict[str, Any]:
        factory = get_session_factory()
        async with factory() as session:
            return await record_event(session, identity_id, event_type, event_name, variant)

    return asyncio.run(_inner())

async def get_experiment_analytics(session: AsyncSession) -> ExperimentSummary:
    """Async implementation (see earlier)."""
    # implementation unchanged
    ...

def get_experiment_analytics_sync() -> ExperimentSummary:
    """Synchronous wrapper for legacy tests.
    Uses a temporary async session and runs the async version.
    """
    from app.database.connection import get_session_factory

    async def _inner() -> ExperimentSummary:
        factory = get_session_factory()
        async with factory() as session:
            return await get_experiment_analytics(session)

    return asyncio.run(_inner())

    """
    Records an experiment event with database-level deduplication.

    Rules enforced:
    1. An identity is exposed to at most one variant (variation lock).
       If a conversion is submitted with a variant that differs from the
       recorded exposure, it is silently corrected to the locked variant.
    2. A conversion is only stored if a prior exposure exists for the
       same identity.  Conversion-without-exposure is rejected (422).
    3. Duplicate events (same experiment_id, identity_id, event_type,
       event_name) are silently deduplicated via ON CONFLICT DO NOTHING.
    """
    if not identity_id or not variant:
        raise ValueError("identity_id and variant are required.")

    # Normalise variant
    variant = variant.lower().strip()
    if variant not in VALID_VARIANTS:
        variant = "guided_review" if "guided" in variant else "control"

    if event_type == "conversion":
        # Enforce that a conversion requires a prior verified exposure
        locked_variant = await _get_locked_variant(session, identity_id)
        if locked_variant is None:
            raise ValueError(
                "Conversion rejected: no prior verified exposure found for this identity. "
                "The exposure event must be recorded before conversions can be attributed."
            )
        # Override submitted variant with the locked variant to prevent cross-arm attribution
        if variant != locked_variant:
            logger.warning(
                "Variant mismatch for identity %s: submitted=%s locked=%s — "
                "attributing conversion to locked variant.",
                identity_id,
                variant,
                locked_variant,
            )
            variant = locked_variant

    record = ExperimentEvent(
        experiment_id=EXPERIMENT_ID,
        identity_id=identity_id,
        event_type=event_type,
        event_name=event_name,
        variant=variant,
    )

    try:
        session.add(record)
        await session.flush()
        await session.commit()
        return {"status": "recorded"}
    except IntegrityError:
        # Unique constraint violation → deduplicated
        await session.rollback()
        return {"status": "deduplicated"}
    except Exception:
        await session.rollback()
        raise


async def get_experiment_analytics(session: AsyncSession) -> ExperimentSummary:
    """
    Computes aggregate experiment analytics using SQL aggregations.

    Counts are:
    - Exposures: distinct identities with an exposure event per variant.
    - Conversions: distinct identities with a conversion event per variant.
    - Enrolled: distinct identities with any event per variant.
    All use COUNT(DISTINCT identity_id) so one noisy client cannot inflate counts.
    """
    # --- Aggregate counts via SQL (single round-trip each) ---
    rows = (await session.execute(
        select(
            ExperimentEvent.variant,
            ExperimentEvent.event_type,
            func.count(ExperimentEvent.identity_id.distinct()).label("cnt"),
        ).where(
            ExperimentEvent.experiment_id == EXPERIMENT_ID,
        ).group_by(
            ExperimentEvent.variant,
            ExperimentEvent.event_type,
        )
    )).all()

    # Total distinct identities (enrolled across the whole experiment)
    total_identities_row = (await session.execute(
        select(func.count(ExperimentEvent.identity_id.distinct())).where(
            ExperimentEvent.experiment_id == EXPERIMENT_ID,
        )
    )).scalar_one()

    # Seed counts
    counts: Dict[str, Dict[str, int]] = {
        "control": {"exposure": 0, "conversion": 0},
        "guided_review": {"exposure": 0, "conversion": 0},
    }
    for row in rows:
        var, etype, cnt = row.variant, row.event_type, row.cnt
        if var in counts and etype in counts[var]:
            counts[var][etype] = cnt

    n_c_exp = counts["control"]["exposure"]
    n_c_conv = counts["control"]["conversion"]
    n_g_exp = counts["guided_review"]["exposure"]
    n_g_conv = counts["guided_review"]["conversion"]

    rate_c = (n_c_conv / n_c_exp) if n_c_exp > 0 else 0.0
    rate_g = (n_g_conv / n_g_exp) if n_g_exp > 0 else 0.0

    z_score, p_val, lift_pct, ci_95, is_sig, winner, status_msg = (
        _calculate_two_proportion_stats(
            n_c=n_c_exp, x_c=n_c_conv, n_t=n_g_exp, x_t=n_g_conv
        )
    )

    abs_diff_pct = round((rate_g - rate_c) * 100.0, 2)
    sig_pct = round((1.0 - p_val) * 100.0, 1) if p_val is not None else None

    # --- Time-series (daily buckets) ---
    daily_rows = (await session.execute(
        select(
            ExperimentEvent.variant,
            ExperimentEvent.event_type,
            func.date_trunc("day", ExperimentEvent.created_at).label("day"),
            func.count(ExperimentEvent.identity_id.distinct()).label("cnt"),
        ).where(
            ExperimentEvent.experiment_id == EXPERIMENT_ID,
        ).group_by(
            ExperimentEvent.variant,
            ExperimentEvent.event_type,
            text("day"),
        ).order_by(text("day"))
    )).all()

    # Bucket daily rows into a dict keyed by ISO date string
    daily_buckets: Dict[str, Dict[str, int]] = {}
    for row in daily_rows:
        day_val = row.day
        day_str = day_val.strftime("%Y-%m-%d") if hasattr(day_val, "strftime") else str(day_val)[:10]
        if day_str not in daily_buckets:
            daily_buckets[day_str] = {
                "control_exposures": 0,
                "control_conversions": 0,
                "guided_review_exposures": 0,
                "guided_review_conversions": 0,
            }
        key = f"{row.variant}_{row.event_type}s"  # e.g. "control_exposures"
        if key in daily_buckets[day_str]:
            daily_buckets[day_str][key] = row.cnt

    time_series = [
        {"date": day, **vals}
        for day, vals in sorted(daily_buckets.items())
    ]

    # --- Assemble response ---
    var_stats = {
        "control": VariationStats(
            variant="control",
            name="Control (Existing Review)",
            description="Standard single-page bill review form with detected fields.",
            traffic_allocation_pct=50.0,
            enrolled_users=counts["control"]["exposure"] + counts["control"]["conversion"],
            exposures=n_c_exp,
            conversions=n_c_conv,
            conversion_rate=round(rate_c, 4),
            conversion_rate_pct=round(rate_c * 100.0, 2),
        ),
        "guided_review": VariationStats(
            variant="guided_review",
            name="Guided Review (Treatment)",
            description="Step-by-step guided review highlighting missing critical fields.",
            traffic_allocation_pct=50.0,
            enrolled_users=counts["guided_review"]["exposure"] + counts["guided_review"]["conversion"],
            exposures=n_g_exp,
            conversions=n_g_conv,
            conversion_rate=round(rate_g, 4),
            conversion_rate_pct=round(rate_g * 100.0, 2),
        ),
    }

    comparison = ComparisonMetrics(
        conversion_lift_pct=round(lift_pct, 2) if lift_pct is not None else (0.0 if (rate_c == 0 and rate_g == 0) else None),
        absolute_difference_pct=abs_diff_pct,
        p_value=round(p_val, 4) if p_val is not None else None,
        z_score=round(z_score, 3) if z_score is not None else None,
        statistical_significance_pct=sig_pct,
        confidence_interval_95=ci_95,
        is_significant=is_sig,
        sample_size_sufficient=bool(n_c_exp >= 20 and n_g_exp >= 20 and (n_c_conv + n_g_conv) >= 5),
        winner=winner,
        status_message=status_msg,
    )

    return ExperimentSummary(
        total_enrolled_users=int(total_identities_row or 0),
        total_exposures=n_c_exp + n_g_exp,
        total_conversions=n_c_conv + n_g_conv,
        last_updated=datetime.now(timezone.utc).isoformat(),
        variations=var_stats,
        comparison=comparison,
        time_series=time_series,
    )
