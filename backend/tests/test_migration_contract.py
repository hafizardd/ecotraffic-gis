from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory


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


def test_single_head_is_the_latest_emission_index():
    config = Config(str(_backend_dir() / "alembic.ini"))
    config.set_main_option("script_location", str(_backend_dir() / "migrations"))
    assert ScriptDirectory.from_config(config).get_heads() == ["b6d8f0a2c4e7"]
