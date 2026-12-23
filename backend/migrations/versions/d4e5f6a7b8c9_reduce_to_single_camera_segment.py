"""reduce the backend schema to the single CCTV and road segment

Revision ID: d4e5f6a7b8c9
Revises: b1a2c3d4e5f6

Owner decision: emission/traffic history starts empty, so the cleanup below is
irreversible. ``downgrade`` is intentionally a no-op; recreate the deleted
tables from the earlier revisions and re-import the city-wide datasets if that
scope is ever needed again.
"""

from typing import Sequence, Union

from alembic import op

revision: str = "d4e5f6a7b8c9"
down_revision: Union[str, None] = "b1a2c3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CAMERA_ID = "atcs_balaikota_timur"
SEGMENT_ID = "SEG-0137"


def upgrade() -> None:
    # History is reset by explicit owner decision (single-camera launch).
    op.execute("DELETE FROM segment_emissions")
    op.execute("DELETE FROM segment_traffic_observations")
    op.execute("DELETE FROM emissions")
    op.execute("DELETE FROM emission_aggregates")

    # Keep only the target camera/segment pair and its mapping.
    op.execute(f"""
        DELETE FROM camera_road_segments m
        USING cameras c, road_segments s
        WHERE m.camera_id = c.id AND m.road_segment_id = s.id
          AND NOT (c.camera_id = '{CAMERA_ID}' AND s.road_segment_id = '{SEGMENT_ID}')
    """)
    op.execute(f"DELETE FROM cameras WHERE camera_id <> '{CAMERA_ID}'")
    op.execute(f"DELETE FROM road_segments WHERE road_segment_id <> '{SEGMENT_ID}'")

    op.execute(f"""
        UPDATE cameras
        SET data_source = 'LIVE', is_active = true
        WHERE camera_id = '{CAMERA_ID}'
    """)

    op.execute(f"""
        UPDATE camera_road_segments m
        SET is_active = true, valid_to = NULL
        FROM cameras c, road_segments s
        WHERE m.camera_id = c.id AND m.road_segment_id = s.id
          AND c.camera_id = '{CAMERA_ID}' AND s.road_segment_id = '{SEGMENT_ID}'
          AND m.lane_or_stream_id = 'default' AND m.valid_from IS NULL
    """)
    op.execute(f"""
        INSERT INTO camera_road_segments (id, camera_id, road_segment_id, lane_or_stream_id, is_active)
        SELECT gen_random_uuid(), c.id, s.id, 'default', true
        FROM cameras c CROSS JOIN road_segments s
        WHERE c.camera_id = '{CAMERA_ID}' AND s.road_segment_id = '{SEGMENT_ID}'
          AND NOT EXISTS (
              SELECT 1 FROM camera_road_segments m
              WHERE m.camera_id = c.id AND m.road_segment_id = s.id
                AND m.lane_or_stream_id = 'default' AND m.valid_from IS NULL
          )
    """)

    # Deprecated segment-level AHP decision columns; the operational metadata
    # bag (ahp_metadata) stays.
    for column in (
        "raw_criteria",
        "normalized_criteria",
        "decision_score",
        "priority",
        "spatial_criteria_status",
    ):
        op.execute(f"ALTER TABLE segment_emissions DROP COLUMN IF EXISTS {column}")

    # City-wide spatial/survey/embedding tables are no longer read or written.
    for table in (
        "activity_grid_hexes",
        "points_of_interest",
        "population_zones",
        "survey_stop_observations",
        "road_segment_name_embeddings",
    ):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")


def downgrade() -> None:
    # No-op: the data deletion is irreversible by owner decision. Restore the
    # previous revision's schema and re-import the datasets to rebuild.
    pass
