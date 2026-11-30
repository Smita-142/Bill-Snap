"""Add experiment_events table for A/B test analytics persistence."""

from alembic import op
import sqlalchemy as sa

revision = "0002_experiment_events"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "experiment_events",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("experiment_id", sa.String(64), nullable=False),
        sa.Column("identity_id", sa.String(128), nullable=False),
        sa.Column("event_type", sa.String(16), nullable=False),    # exposure | conversion
        sa.Column("event_name", sa.String(64), nullable=False),    # $flag_exposure | bill_saved_successfully
        sa.Column("variant", sa.String(64), nullable=False),       # control | guided_review
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        # Deduplication: one exposure OR one conversion per identity per experiment
        sa.UniqueConstraint(
            "experiment_id",
            "identity_id",
            "event_type",
            "event_name",
            name="uq_experiment_event_per_identity",
        ),
    )

    # Composite index for analytics aggregation queries
    op.create_index(
        "ix_experiment_events_lookup",
        "experiment_events",
        ["experiment_id", "variant", "event_type"],
    )
    # Index for variation-lock lookups (find exposure for a given identity)
    op.create_index(
        "ix_experiment_events_identity",
        "experiment_events",
        ["experiment_id", "identity_id", "event_type"],
    )


def downgrade():
    op.drop_index("ix_experiment_events_identity", table_name="experiment_events")
    op.drop_index("ix_experiment_events_lookup", table_name="experiment_events")
    op.drop_table("experiment_events")
