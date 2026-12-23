"""Index segment emissions in the order the latest-fact query reads them.

Replaces the (road_segment_id, period_end) index, whose columns are its prefix.
Queries on (road_segment_id, period_start) keep using the unique constraint
uq_segment_emission_period_version, which Postgres scans in both directions.

Revision ID: b6d8f0a2c4e7
Revises: d4e5f6a7b8c9
"""

import sqlalchemy as sa
from alembic import op

revision = "b6d8f0a2c4e7"
down_revision = "d4e5f6a7b8c9"
branch_labels = None
depends_on = None


def upgrade():
    op.create_index(
        "ix_segment_emissions_latest",
        "segment_emissions",
        [
            "road_segment_id",
            sa.text("period_end DESC"),
            sa.text("calculation_version DESC"),
            sa.text("calculated_at DESC"),
        ],
    )
    op.drop_index("ix_segment_emissions_segment_period", table_name="segment_emissions")


def downgrade():
    op.create_index(
        "ix_segment_emissions_segment_period",
        "segment_emissions",
        ["road_segment_id", "period_end"],
    )
    op.drop_index("ix_segment_emissions_latest", table_name="segment_emissions")
