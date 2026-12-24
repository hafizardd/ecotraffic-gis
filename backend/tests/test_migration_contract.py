from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

import app.models  # noqa: F401
from app.core.database import Base


def _backend_dir() -> Path:
    return Path(__file__).parents[1]


def test_segment_migration_declares_all_pipeline_tables():
    migration_dir = _backend_dir() / "migrations" / "versions"
    source = next(migration_dir.glob("*_add_segment_emission_pipeline.py")).read_text()
    for table in (
        "road_segments",
        "camera_road_segments",
        "segment_traffic_observations",
        "segment_emissions",
    ):
        assert f'"{table}"' in source


def test_single_head_is_the_index_optimization():
    config = Config(str(_backend_dir() / "alembic.ini"))
    config.set_main_option("script_location", str(_backend_dir() / "migrations"))
    assert ScriptDirectory.from_config(config).get_heads() == ["d9f3b5a7c2e4"]


def test_models_match_optimized_indexes():
    index_names = {
        index.name for table in Base.metadata.tables.values() for index in table.indexes
    }
    expected_added = {
        "ix_camera_road_segments_road_segment_id",
        "ix_segment_emissions_live_period_start",
        "ix_segment_traffic_observations_interval_segment_captured",
    }
    expected_dropped = {
        "ix_segment_emissions_calculated_at",
        "ix_segment_emissions_period_segment",
        "ix_segment_traffic_observations_camera_stream_period",
        "ix_cameras_next_sample_at",
        "ix_cameras_status",
    }
    assert expected_added <= index_names
    assert expected_dropped.isdisjoint(index_names)


def test_jsonb_migration_targets_all_drift_columns():
    migration_dir = _backend_dir() / "migrations" / "versions"
    source = next(migration_dir.glob("*_migrate_json_columns_to_jsonb.py")).read_text()
    for table, column in (
        ("road_segments", "spatial_metadata"),
        ("segment_traffic_observations", "raw_detected_count"),
        ("segment_emissions", "source_cameras"),
        ("segment_emissions", "source_streams"),
        ("segment_emissions", "raw_counts"),
        ("segment_emissions", "volume_per_hour"),
        ("segment_emissions", "vkt_km_h"),
        ("segment_emissions", "pollutant_totals_g_h"),
        ("segment_emissions", "category_pollutant_breakdown_g_h"),
        ("segment_emissions", "ahp_metadata"),
    ):
        assert f'("{table}", "{column}"' in source
