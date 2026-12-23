"""Actual PostgreSQL JSONB/DISTINCT/AVG and HTTP/export contracts.

Set ANALYTICS_TEST_DATABASE_URL to a disposable PostgreSQL database. Each test
owns a unique schema. Spatial columns are irrelevant to these analytics queries;
minimal road/camera tables let the suite run without installing PostGIS.
"""

import csv
import io
import json
import os
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import event, insert, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.analytics.dependencies import analytics_db
from app.analytics.handler import router
from app.core.errors import add_app_error_handler
from app.emissions.domain.tier2_factors import POLLUTANTS, VEHICLE_CATEGORIES
from app.emissions.model import SegmentEmission

URL = os.getenv("ANALYTICS_TEST_DATABASE_URL")
pytestmark = [
    pytest.mark.asyncio,
    pytest.mark.skipif(not URL, reason="ANALYTICS_TEST_DATABASE_URL is not configured"),
]
BASE = datetime(2026, 9, 10, 0, 0, tzinfo=UTC)
SEGMENT = "SEG-0137"


@pytest_asyncio.fixture
async def api():
    schema = "analytics_test_" + uuid.uuid4().hex
    engine = create_async_engine(
        URL, connect_args={"server_settings": {"search_path": schema + ",public"}}
    )
    ids = {name: uuid.uuid4() for name in ["SEG-0137", "camera"]}
    async with engine.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
        await conn.execute(
            text(
                "CREATE TABLE road_segments (id UUID PRIMARY KEY, road_segment_id VARCHAR(100), name VARCHAR(255), spatial_metadata JSONB)"
            )
        )
        await conn.execute(
            text(
                "CREATE TABLE cameras (id UUID PRIMARY KEY, camera_id VARCHAR(100), is_active BOOLEAN, data_source VARCHAR(20))"
            )
        )
        await conn.execute(
            text(
                "CREATE TABLE camera_road_segments (road_segment_id UUID, camera_id UUID, is_active BOOLEAN)"
            )
        )
        await conn.run_sync(SegmentEmission.__table__.create)
        await conn.execute(
            text("INSERT INTO cameras VALUES (:id, :camera_id, true, 'LIVE')"),
            {"id": ids["camera"], "camera_id": "atcs_balaikota_timur"},
        )
        await conn.execute(
            text(
                "INSERT INTO road_segments VALUES (:id, :segment, :name, CAST(:metadata AS jsonb))"
            ),
            {
                "id": ids[SEGMENT],
                "segment": SEGMENT,
                "name": "Jalan Kenari",
                "metadata": json.dumps({}),
            },
        )
        await conn.execute(
            text("INSERT INTO camera_road_segments VALUES (:segment, :camera, true)"),
            {"segment": ids[SEGMENT], "camera": ids["camera"]},
        )
        for minute, kg, version, source in [
            (0, 999, 1, "LIVE"),
            (0, 1, 2, "LIVE"),
            (1, 3, 2, "LIVE"),
            (2, 9999, 2, "SYNTHETIC"),
        ]:
            start = BASE + timedelta(minutes=minute)
            await conn.execute(
                insert(SegmentEmission).values(
                    id=uuid.uuid4(),
                    road_segment_id=ids[SEGMENT],
                    period_start=start,
                    period_end=start + timedelta(minutes=1),
                    calculated_at=start + timedelta(minutes=1, seconds=2),
                    calculation_version=version,
                    observation_duration_seconds=60,
                    aggregation_policy="sum_independent_streams",
                    source_cameras=["camera"],
                    source_streams=["main"],
                    source_observation_count=1,
                    vehicle_count_semantics="interval_count",
                    raw_counts={c: 1 for c in VEHICLE_CATEGORIES},
                    volume_per_hour={c: 60 for c in VEHICLE_CATEGORIES},
                    vkt_km_h={c: 30 for c in VEHICLE_CATEGORIES},
                    pollutant_totals_g_h={p: kg * 1000 for p in POLLUTANTS},
                    category_pollutant_breakdown_g_h={},
                    ahp_metadata={
                        "source_mode": source,
                        "calculation_mode": "flow_based_segment",
                    },
                )
            )
    app = FastAPI()
    add_app_error_handler(app)
    app.include_router(router)

    async def session():
        async with AsyncSession(engine) as db:
            yield db

    app.dependency_overrides[analytics_db] = session
    params = {"from": BASE.isoformat(), "to": (BASE + timedelta(hours=1)).isoformat()}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client, params, engine
    async with engine.begin() as conn:
        await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    await engine.dispose()


async def test_trend_averages_samples_of_the_single_segment(api):
    client, params, _ = api
    response = await client.get(
        "/api/analytics/emissions/trend", params={**params, "bucket": "1h"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["segment_id"] == SEGMENT
    assert body["corridor_id"] is None and body["search"] is None
    point = body["data"][0]
    for p in POLLUTANTS:
        assert (
            point[f"{p.lower()}_kg_h"] == 2
        )  # mean(1, 3); old version and synthetic excluded
    assert point["segment_count"] == 1
    assert point["sample_count"] == 2


async def test_composition_uses_the_single_segment(api):
    client, params, _ = api
    composition = (
        await client.get("/api/analytics/emissions/composition", params=params)
    ).json()
    assert composition["segment_id"] == SEGMENT
    assert len(composition["data"]) == 8
    assert all(p["kg_h"] == 2 for p in composition["data"])


async def test_latest_has_eight_pollutants_and_actual_freshness(api):
    client, params, _ = api
    response = await client.get("/api/analytics/emissions/latest", params=params)
    assert response.status_code == 200, response.text
    data = response.json()
    assert len(data["segments"]) == 1
    assert data["segments"][0]["segment_id"] == SEGMENT
    assert data["summary"]["emissions_kg_h"]["co2"] == 3
    for row in data["segments"]:
        assert set(row["emissions_kg_h"]) == {p.lower() for p in POLLUTANTS}
        assert row["freshness_seconds"] >= 0
        assert row["processed_at"] and row["observed_at"]
        assert row["calculation_version"] == 2


async def test_history_pagination_and_exports_use_identical_facts(api):
    client, params, _ = api
    response = await client.get(
        "/api/analytics/emissions/history", params={**params, "page": 1, "page_size": 1}
    )
    assert response.status_code == 200, response.text
    assert response.json()["total"] == 2
    assert len(response.json()["data"]) == 1
    exported = await client.get(
        "/api/analytics/emissions/export", params={**params, "format": "json"}
    )
    assert exported.status_code == 200, exported.text
    records = exported.json()["data"]
    assert len(records) == 2
    assert (
        records[0] == response.json()["data"][0]
        or records[0]["id"] == response.json()["data"][0]["id"]
    )
    csv_response = await client.get(
        "/api/analytics/emissions/export", params={**params, "format": "csv"}
    )
    assert csv_response.status_code == 200, csv_response.text
    rows = list(csv.DictReader(io.StringIO(csv_response.text.lstrip("\ufeff"))))
    assert len(rows) == 2
    assert float(rows[0]["co2_kg_h"]) == records[0]["emissions_kg_h"]["co2"]
    assert float(rows[0]["car_vehicles_h"]) == records[0]["volume_per_hour"]["car"]


async def test_vehicle_analytics_rank_the_single_segment(api):
    client, params, _ = api
    response = await client.get("/api/analytics/emissions/vehicles", params=params)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body["totals"]) == {"car", "motorcycle", "bus", "truck"}
    assert (
        body["totals"]["car"] == 60
    )  # mean volume of the single segment, synthetic excluded
    assert body["composition"][0]["share"] == 0.25
    assert [row["key"] for row in body["composition"]] == [
        "car",
        "motorcycle",
        "bus",
        "truck",
    ]
    assert len(body["ranking"]) == 1
    assert body["ranking"][0]["segment_id"] == SEGMENT
    assert body["ranking"][0]["total_veh_h"] == 240  # four categories x 60
    assert body["vkt"]["car"] == 30
    assert body["series"][0]["car_veh_h"] == 60


async def test_history_delete_beyond_scope_matches_dry_run(api):
    client, params, _ = api
    before = (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page": 1}
        )
    ).json()
    options = {**params, "page": 1, "page_size": 1, "scope": "beyond"}
    preview = await client.request(
        "DELETE",
        "/api/analytics/emissions/history",
        params={**options, "dry_run": "true"},
    )
    assert preview.status_code == 200, preview.text
    assert preview.json() == {"matched": 1, "truncated": False}
    deleted = await client.request(
        "DELETE",
        "/api/analytics/emissions/history",
        params={**options, "dry_run": "false"},
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"deleted": 1, "truncated": False}
    remaining = (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page": 1}
        )
    ).json()
    # The visible row for the oldest period is gone; its superseded version becomes visible.
    assert remaining["total"] == before["total"]
    assert any(
        row["id"] != old["id"] for row, old in zip(remaining["data"], before["data"])
    )
    assert all(row["segment_id"] == SEGMENT for row in remaining["data"])


async def test_history_delete_page_scope_respects_the_single_segment(api):
    client, params, _ = api
    options = {**params, "page": 1, "page_size": 1, "scope": "page"}
    deleted = await client.request(
        "DELETE",
        "/api/analytics/emissions/history",
        params={**options, "dry_run": "false"},
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["deleted"] == 1
    remaining = (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page": 1}
        )
    ).json()
    assert remaining["total"] == 1
    assert all(row["segment_id"] == SEGMENT for row in remaining["data"])


async def test_history_delete_rejects_unknown_sort(api):
    client, params, _ = api
    response = await client.request(
        "DELETE", "/api/analytics/emissions/history", params={**params, "sort": "nope"}
    )
    assert response.status_code == 422


async def test_empty_ranges_and_invalid_inputs(api):
    client, params, _ = api
    for extra, expected in [
        ({"from": params["to"], "to": params["from"]}, 422),
        ({"from": "bad-date"}, 422),
        ({"from": "2026-09-10T00:00:00"}, 422),
        ({"bucket": "invalid"}, 422),
    ]:
        response = await client.get(
            "/api/analytics/emissions/trend", params={**params, **extra}
        )
        assert response.status_code == expected, response.text
    # Segment/corridor filters are gone: unknown values are ignored, not a 404.
    for extra in ({"segment_id": "missing"}, {"corridor_id": "missing"}):
        response = await client.get(
            "/api/analytics/emissions/trend", params={**params, **extra}
        )
        assert response.status_code == 200, response.text
        assert response.json()["segment_id"] == SEGMENT
    for path in ("top-corridors", "historical-cameras", "options"):
        assert (
            await client.get(f"/api/analytics/emissions/{path}")
        ).status_code == 404, path
    empty = {
        "from": (BASE + timedelta(days=1)).isoformat(),
        "to": (BASE + timedelta(days=2)).isoformat(),
    }
    assert (
        await client.get(
            "/api/analytics/emissions/history", params={**empty, "page": 1}
        )
    ).json()["total"] == 0
    assert (await client.get("/api/analytics/emissions/trend", params=empty)).json()[
        "data"
    ] == []
    assert (
        await client.get("/api/analytics/emissions/composition", params=empty)
    ).json()["sample_count"] == 0


async def _insert_snapshot_row(engine, minute=5):
    """One occupancy-derived sample so the estimated bucket is non-empty."""
    async with engine.begin() as conn:
        start = BASE + timedelta(minutes=minute)
        await conn.execute(
            insert(SegmentEmission).values(
                id=uuid.uuid4(),
                road_segment_id=(
                    await conn.execute(
                        text(
                            "SELECT id FROM road_segments WHERE road_segment_id = :segment"
                        ),
                        {"segment": SEGMENT},
                    )
                ).first()[0],
                period_start=start,
                period_end=start + timedelta(minutes=1),
                calculated_at=start + timedelta(minutes=1, seconds=2),
                calculation_version=1,
                observation_duration_seconds=60,
                aggregation_policy="sum_independent_streams",
                source_cameras=["camera"],
                source_streams=["main"],
                source_observation_count=1,
                vehicle_count_semantics="snapshot_occupancy",
                raw_counts={c: 1 for c in VEHICLE_CATEGORIES},
                volume_per_hour={c: 60 for c in VEHICLE_CATEGORIES},
                vkt_km_h={c: 30 for c in VEHICLE_CATEGORIES},
                pollutant_totals_g_h={p: 1000 for p in POLLUTANTS},
                category_pollutant_breakdown_g_h={},
                ahp_metadata={
                    "source_mode": "LIVE",
                    "calculation_mode": "live_occupancy_estimate",
                },
            )
        )


async def test_history_quality_status_buckets_reconcile(api):
    client, params, engine = api
    await _insert_snapshot_row(engine)
    unfiltered = (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page": 1}
        )
    ).json()
    observed = (
        await client.get(
            "/api/analytics/emissions/history",
            params={**params, "page": 1, "quality_status": "observed"},
        )
    ).json()
    estimated = (
        await client.get(
            "/api/analytics/emissions/history",
            params={**params, "page": 1, "quality_status": "estimated"},
        )
    ).json()
    assert observed["total"] + estimated["total"] == unfiltered["total"]
    assert estimated["total"] == 1
    assert all(row["quality_status"] == "estimated" for row in estimated["data"])
    assert all(row["quality_status"] == "observed" for row in observed["data"])


async def test_history_source_mode_filter_and_page_size_bounds(api):
    client, params, _ = api
    live = (
        await client.get(
            "/api/analytics/emissions/history",
            params={**params, "page": 1, "source_mode": "LIVE"},
        )
    ).json()
    assert live["total"] == 2
    # History/export always scope to the live camera; client source_mode is ignored
    # and the synthetic sample stays excluded.
    synthetic = (
        await client.get(
            "/api/analytics/emissions/history",
            params={**params, "page": 1, "source_mode": "SYNTHETIC"},
        )
    ).json()
    assert synthetic["source_mode"] == "ACTIVE_LIVE"
    assert synthetic["total"] == live["total"] == 2
    assert all(row["source_mode"] == "LIVE" for row in synthetic["data"])
    assert (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page_size": 1}
        )
    ).status_code == 200
    assert (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page_size": 200}
        )
    ).status_code == 200
    assert (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page_size": 201}
        )
    ).status_code == 422


async def test_replay_rows_stay_out_of_live_history_and_export(api):
    client, params, engine = api
    async with engine.begin() as conn:
        segment = (
            await conn.execute(
                text("SELECT id FROM road_segments WHERE road_segment_id = :segment"),
                {"segment": SEGMENT},
            )
        ).first()[0]
        start = BASE + timedelta(minutes=10)
        await conn.execute(
            insert(SegmentEmission).values(
                id=uuid.uuid4(),
                road_segment_id=segment,
                period_start=start,
                period_end=start + timedelta(hours=1),
                calculated_at=start + timedelta(hours=1),
                calculation_version=3,
                observation_duration_seconds=3600,
                aggregation_policy="sum_independent_streams",
                source_cameras=[],
                source_streams=[],
                source_observation_count=1,
                vehicle_count_semantics="snapshot_occupancy",
                raw_counts={c: 1 for c in VEHICLE_CATEGORIES},
                volume_per_hour={c: 60 for c in VEHICLE_CATEGORIES},
                vkt_km_h={c: 30 for c in VEHICLE_CATEGORIES},
                pollutant_totals_g_h={p: 1000 for p in POLLUTANTS},
                category_pollutant_breakdown_g_h={},
                ahp_metadata={
                    "source_mode": "REPLAY",
                    "calculation_mode": "replay_hourly_mean",
                    "calculation_metadata": {
                        "is_interpolated": True,
                        "interpolation_method": "linear",
                    },
                },
            )
        )
    history = (
        await client.get(
            "/api/analytics/emissions/history", params={**params, "page": 1}
        )
    ).json()
    assert history["source_mode"] == "ACTIVE_LIVE"
    assert history["total"] == 2
    assert all(row["source_mode"] == "LIVE" for row in history["data"])
    exported = await client.get(
        "/api/analytics/emissions/export", params={**params, "format": "csv"}
    )
    assert exported.status_code == 200
    rows = list(csv.DictReader(io.StringIO(exported.text.lstrip("\ufeff"))))
    assert len(rows) == 2
    assert all(row["source_mode"] == "LIVE" for row in rows)
    assert all(row["is_interpolated"] == "False" for row in rows)


async def _selects(engine, client, path, params):
    statements = []

    def record(_conn, _cursor, statement, *_):
        statements.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        response = await client.get(f"/api/analytics/emissions/{path}", params=params)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)
    assert response.status_code == 200, response.text
    return response.json(), len(statements)


async def test_dashboard_reads_use_few_round_trips(api):
    client, params, engine = api
    # Without dates, vehicles must first find the period; latest and cursor history never need it.
    assert (await _selects(engine, client, "latest", {}))[1] == 1
    assert (await _selects(engine, client, "vehicles", {}))[1] == 2
    assert (await _selects(engine, client, "history", {}))[1] == 1
    assert (await _selects(engine, client, "history", {**params, "page": 1}))[1] == 1


async def test_history_cursor_pagination_walks_all_rows_without_duplicates(api):
    client, _, engine = api
    for order in ("desc", "asc"):
        seen = []
        cursor = None
        while True:
            query = {"page_size": 1, "order": order}
            if cursor:
                query["cursor"] = cursor
            body, queries = await _selects(engine, client, "history", query)
            assert queries == 1
            seen.extend(row["period_start"] for row in body["data"])
            if not body["has_more"]:
                assert body["next_cursor"] is None
                break
            assert body["next_cursor"]
            cursor = body["next_cursor"]
        assert len(seen) == 2
        assert seen == sorted(seen, reverse=(order == "desc"))


async def test_history_cursor_validation(api):
    client, params, _ = api
    for query in (
        {"cursor": "not-a-timestamp"},
        {"cursor": "2026-09-10T00:00:00"},
        {"page": 1, "cursor": "2026-09-10T00:00:00Z"},
        {"sort": "segment_name"},
        {**params, "from": params["to"], "to": params["from"]},
    ):
        response = await client.get("/api/analytics/emissions/history", params=query)
        assert response.status_code == 422, f"{query}: {response.status_code}"


async def test_history_page_past_the_end_still_reports_the_total(api):
    client, params, engine = api
    body, queries = await _selects(engine, client, "history", {**params, "page": 9})
    assert body["data"] == [] and body["total"] == 2
    assert queries == 2


async def test_vehicle_totals_average_samples_not_buckets(api):
    client, params, engine = api
    await _insert_snapshot_row(engine, minute=10)
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE segment_emissions SET volume_per_hour = "
                "jsonb_set(volume_per_hour, '{car}', '120') WHERE calculation_version = 1"
            )
        )
    body, _ = await _selects(engine, client, "vehicles", {**params, "bucket": "5m"})
    # Samples 60, 60 | 120: buckets average 60 and 120, the period averages 80.
    assert [point["car_veh_h"] for point in body["series"]] == [60, 120]
    assert set(body["series"][0]) == {
        "timestamp",
        *[f"{c}_veh_h" for c in VEHICLE_CATEGORIES],
        "segment_count",
    }
    assert body["totals"]["car"] == 80
    assert body["sample_count"] == 3 and body["estimated_sample_count"] == 1
    assert body["ranking"][0]["segment_name"] == "Jalan Kenari"


async def test_vehicles_without_facts_are_empty_not_zero(api):
    client, _, engine = api
    empty = {
        "from": (BASE + timedelta(days=1)).isoformat(),
        "to": (BASE + timedelta(days=2)).isoformat(),
    }
    body, _ = await _selects(engine, client, "vehicles", empty)
    assert body["totals"]["car"] is None and body["total_vkt_km_h"] is None
    assert body["series"] == [] and body["ranking"] == []
    assert body["sample_count"] == 0


async def test_latest_and_period_reads_can_use_an_index(api):
    _, _, engine = api
    async with engine.begin() as conn:
        # The table is tiny, so forbid the plans Postgres prefers for tiny tables.
        await conn.execute(text("SET LOCAL enable_seqscan = off"))
        await conn.execute(text("SET LOCAL enable_bitmapscan = off"))
        await conn.execute(text("SET LOCAL enable_sort = off"))
        for order, index in [
            (
                "period_end DESC, calculation_version DESC, calculated_at DESC",
                "Index Scan using ix_segment_emissions_latest",
            ),
            (
                "period_start DESC",
                "Index Scan Backward using uq_segment_emission_period_version",
            ),
        ]:
            plan = await conn.execute(
                text(
                    "EXPLAIN SELECT * FROM segment_emissions WHERE road_segment_id = "
                    f"'{uuid.uuid4()}' ORDER BY {order} LIMIT 1"
                )
            )
            assert index in "\n".join(plan.scalars())
