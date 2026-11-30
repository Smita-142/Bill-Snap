"""
SQLAlchemy model for A/B experiment event storage.
Stores exposure and conversion events with built-in deduplication via unique constraint.
"""
import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, String, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class ExperimentEvent(Base):
    __tablename__ = "experiment_events"
    __table_args__ = (
        # One exposure OR one conversion per identity per experiment (deduplication at DB level)
        UniqueConstraint(
            "experiment_id",
            "identity_id",
            "event_type",
            "event_name",
            name="uq_experiment_event_per_identity",
        ),
        # Fast lookup for analytics aggregation
        Index("ix_experiment_events_lookup", "experiment_id", "variant", "event_type"),
        # Fast lookup for variation-lock check (find exposure for a given identity)
        Index("ix_experiment_events_identity", "experiment_id", "identity_id", "event_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    experiment_id: Mapped[str] = mapped_column(String(64), nullable=False)
    identity_id: Mapped[str] = mapped_column(String(128), nullable=False)
    event_type: Mapped[str] = mapped_column(String(16), nullable=False)   # exposure | conversion
    event_name: Mapped[str] = mapped_column(String(64), nullable=False)   # $flag_exposure | bill_saved_successfully
    variant: Mapped[str] = mapped_column(String(64), nullable=False)      # control | guided_review
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
