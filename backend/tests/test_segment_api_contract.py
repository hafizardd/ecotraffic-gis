import uuid
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import analytics_emissions, bangjo
from app.api.routes.segment_emissions import _iso
from app.core.database import get_db
from app.schemas.segment_emission import SegmentEmissionMapItem


def test_map_response_is_lightweight():
    item = SegmentEmissionMapItem(
        road_segment_id="segment-1",
        total_emission=12345.67,
        calculated_at="2026-09-03T10:00:00Z",
    )
    assert set(item.model_dump()) == {
        "road_segment_id",
        "total_emission",
        "calculated_at",
        "observed_at",
        "data_age_seconds",
        "freshness_status",
        "vehicle_count_semantics",
        "source_cameras",
        "data_status",
        "borrowed_from",
        "is_static",
        "is_interpolated",
    }


def test_geojson_temporal_fields_serialize_as_iso_strings_or_null():
    from datetime import datetime, timezone

    moment = datetime(2026, 9, 6, 13, 0, tzinfo=timezone.utc)
    assert _iso(moment) == "2026-09-06T13:00:00+00:00"
    assert _iso(None) is None
    assert isinstance(_iso(moment), str)


def test_removed_multi_camera_routes_return_404():
    app = FastAPI()
    app.include_router(analytics_emissions.router)
    app.include_router(bangjo.router)
    client = TestClient(app)

    for path in (
        "/api/analytics/emissions/top-corridors",
        "/api/analytics/emissions/historical-cameras",
        "/api/analytics/emissions/options",
    ):
        assert client.get(path).status_code == 404, path
    assert client.post("/api/chat/bangjo/auto-insight", json={}).status_code == 404
