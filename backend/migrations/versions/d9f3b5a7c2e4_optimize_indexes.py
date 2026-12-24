"""Add missing FK and partial indexes; drop unused indexes.

Adds indexes matching hot read and cascade patterns:
- ``camera_road_segments(road_segment_id)``
- ``segment_emissions(road_segment_id, period_start DESC, calculation_version DESC)``
  WHERE ``(ahp_metadata->>'source_mode') = 'LIVE'``
- ``segment_traffic_observations(road_segment_id, captured_at)``
  WHERE ``vehicle_count_semantics = 'interval_count'``

Drops unused indexes that add write overhead without matching current queries.

Revision ID: d9f3b5a7c2e4
Revises: c8e2a4f6b1d3
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d9f3b5a7c2e4"
down_revision: str | None = "c8e2a4f6b1d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_camera_road_segments_road_segment_id",
        "camera_road_segments",
        ["road_segment_id"],
    )
    op.create_index(
        "ix_segment_emissions_live_period_start",
        "segment_emissions",
        [
            "road_segment_id",
            sa.text("period_start DESC"),
            sa.text("calculation_version DESC"),
        ],
        postgresql_where=sa.text("(ahp_metadata->>'source_mode') = 'LIVE'"),
    )
    op.create_index(
        "ix_segment_traffic_observations_interval_segment_captured",
        "segment_traffic_observations",
        ["road_segment_id", "captured_at"],
        postgresql_where=sa.text("vehicle_count_semantics = 'interval_count'"),
    )

    op.drop_index("ix_segment_emissions_calculated_at", table_name="segment_emissions")
    op.drop_index("ix_segment_emissions_period_segment", table_name="segment_emissions")
    op.drop_index(
        "ix_segment_traffic_observations_camera_stream_period",
        table_name="segment_traffic_observations",
    )
    op.drop_index("ix_cameras_next_sample_at", table_name="cameras")
    op.drop_index("ix_cameras_status", table_name="cameras")


def downgrade() -> None:
    op.create_index("ix_cameras_status", "cameras", ["status"], unique=False)
    op.create_index("ix_cameras_next_sample_at", "cameras", ["next_sample_at"])
    op.create_index(
        "ix_segment_traffic_observations_camera_stream_period",
        "segment_traffic_observations",
        ["camera_id", "lane_or_stream_id", "captured_at"],
    )
    op.create_index(
        "ix_segment_emissions_period_segment",
        "segment_emissions",
        ["period_start", "road_segment_id"],
    )
    op.create_index(
        "ix_segment_emissions_calculated_at",
        "segment_emissions",
        ["calculated_at"],
    )

    op.drop_index(
        "ix_segment_traffic_observations_interval_segment_captured",
        table_name="segment_traffic_observations",
    )
    op.drop_index(
        "ix_segment_emissions_live_period_start",
        table_name="segment_emissions",
    )
    op.drop_index(
        "ix_camera_road_segments_road_segment_id",
        table_name="camera_road_segments",
    )
