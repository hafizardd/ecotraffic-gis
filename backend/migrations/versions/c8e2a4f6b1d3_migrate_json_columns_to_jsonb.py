"""Migrate plain JSON columns to JSONB to match the SQLAlchemy models.

Postgres currently stores these 10 columns as ``json`` (created by
f4a1c8d9e2b3) while the ORM models declare ``JSONB``. Converting them avoids
re-parsing JSON text on every ``->>`` extraction and enables expression and
partial indexing on ``ahp_metadata``.

Revision ID: c8e2a4f6b1d3
Revises: b6d8f0a2c4e7
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c8e2a4f6b1d3"
down_revision: str | None = "b6d8f0a2c4e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS: tuple[tuple[str, str, bool], ...] = (
    ("road_segments", "spatial_metadata", True),
    ("segment_traffic_observations", "raw_detected_count", False),
    ("segment_emissions", "source_cameras", False),
    ("segment_emissions", "source_streams", False),
    ("segment_emissions", "raw_counts", False),
    ("segment_emissions", "volume_per_hour", True),
    ("segment_emissions", "vkt_km_h", True),
    ("segment_emissions", "pollutant_totals_g_h", False),
    ("segment_emissions", "category_pollutant_breakdown_g_h", False),
    ("segment_emissions", "ahp_metadata", False),
)


def upgrade() -> None:
    for table_name, column_name, nullable in _COLUMNS:
        op.alter_column(
            table_name,
            column_name,
            existing_type=sa.JSON(),
            type_=postgresql.JSONB(),
            existing_nullable=nullable,
            postgresql_using=f"{column_name}::jsonb",
        )


def downgrade() -> None:
    for table_name, column_name, nullable in reversed(_COLUMNS):
        op.alter_column(
            table_name,
            column_name,
            existing_type=postgresql.JSONB(),
            type_=sa.JSON(),
            existing_nullable=nullable,
            postgresql_using=f"{column_name}::json",
        )
