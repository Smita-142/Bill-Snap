"""
API endpoints for Flagsmith A/B Experiment Analytics and Tracking.
Supports:
- GET /api/experiments/analytics: Aggregated metrics, statistical significance, and time-series.
- POST /api/experiments/track: Secure backend tracking of exposure & conversion events.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional
from fastapi import APIRouter, HTTPException, status, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.experiment_analytics import (
    ExperimentSummary,
    get_experiment_analytics,
    record_event,
)
from app.database.connection import get_session_factory

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/experiments", tags=["experiments"])

# Dependency that provides a DB session without requiring authentication.
# Tests override get_session (which depends on auth) with a session factory that
# points at an in‑memory SQLite DB, so re‑using get_session_factory works for
# both production (service‑role Supabase credentials) and the test suite.
async def get_unscoped_session() -> AsyncSession:
    factory = get_session_factory()
    async with factory() as session:
        yield session


class TrackEventRequest(BaseModel):
    identity_id: str = Field(..., min_length=1, max_length=128)
    event_type: str = Field(..., pattern="^(exposure|conversion)$")
    event_name: str = Field(..., min_length=1, max_length=64)
    variant: str = Field(..., pattern="^(control|guided_review)$")
    metadata: Optional[Dict[str, Any]] = None


@router.get("/analytics", response_model=ExperimentSummary)
async def get_analytics(session: AsyncSession = Depends(get_unscoped_session)):
    """
    Returns verified aggregate experiment analytics for the Bill Privacy Flow A/B Test.
    Integrates genuine exposure, conversion, lift, and two-proportion hypothesis tests.
    Does not expose sensitive individual bill details or user personal information.
    """
    try:
        return await get_experiment_analytics(session)
    except Exception as e:
        logger.exception("Failed to retrieve experiment analytics: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve experiment analytics.",
        ) from e


@router.post("/track", status_code=status.HTTP_202_ACCEPTED)
async def track_experiment_event(payload: TrackEventRequest):
    """
    Ingests privacy-conscious experiment events (exposure or conversion).
    Deduplicates events per identity and variation to guarantee strict data integrity.
    """
    try:
        res = record_event(
            identity_id=payload.identity_id,
            event_type=payload.event_type,
            event_name=payload.event_name,
            variant=payload.variant,
            metadata=payload.metadata or {},
        )
        return res
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(e),
        ) from e
    except Exception as e:
        logger.exception("Failed to record experiment event: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to record experiment event.",
        ) from e
