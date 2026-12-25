from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy.dialects import postgresql

from app.analytics import repository, service
from app.analytics.domain import (
    EXPORT_FIELDS,
    AnalyticsFilter,
    decode_history_cursor,
    encode_history_cursor,
    export_row,
    serialize_history,
    vehicle_composition,
)
from app.core.errors import TooLarge
from app.emissions.domain.fact_serializer import serialize_fact
from app.emissions.domain.reconciliation import (
    pick_observations,
    reconciliation_start,
)
from app.emissions.domain.segment_emission import calculate_segment_emission
from app.emissions.domain.segment_observation import (
    SegmentTrafficObservation,
    VehicleCountSemantics,
)
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.live.repository.segment_state import save_segment_state
from app.tracking.domain.flow import FlowState, FlowWindow, add_exits, count_exits

BASE = datetime(2026, 9, 10, 0, 0, tzinfo=UTC)


def test_reconciliation_advances_across_long_camera_outages():
    next_observation = BASE + timedelta(days=2)
    start = reconciliation_start(BASE, BASE, next_observation, 60)
    assert start <= next_observation < start + timedelta(seconds=120 * 60)


def track(inside=True):
    return {"id": 7, "cls": "car", "inside_roi": inside}


def test_flow_never_recounts_a_returning_id_and_prunes_expired_ids():
    state = FlowState(min_frames=1, exit_frames=2)
    state, _ = count_exits(state, [track()])
    state, exits = count_exits(state, [track(False)])
    assert exits["car"] == 1
    state, _ = count_exits(state, [track()])
    state, exits = count_exits(state, [track(False)])
    assert exits["car"] == 0
    for _ in range(state.retention_frames):
        state, _ = count_exits(state, [])
    assert not state.tracks


def test_flow_window_measures_duration_and_preserves_tracks_across_windows():
    window = FlowWindow(10, max_gap_seconds=6)
    window, completed = add_exits(window, {}, BASE)
    assert completed is None
    window, completed = add_exits(window, {"car": 2}, BASE + timedelta(seconds=5))
    assert completed is None
    window, completed = add_exits(window, {"car": 3}, BASE + timedelta(seconds=10.5))
    counts, duration, observed_at = completed
    assert counts["car"] == 5
    assert duration == 10.5
    assert observed_at == BASE + timedelta(seconds=10.5)
    assert window.counts["car"] == 0


def test_capture_gaps_are_not_recorded_as_zero_flow():
    window = FlowWindow(10)
    window, _ = add_exits(window, {}, BASE)
    window, _ = add_exits(window, {"car": 5}, BASE + timedelta(seconds=3))
    window, completed = add_exits(window, {}, BASE + timedelta(seconds=60))
    assert completed is None
    assert window.counts["car"] == 0
    window, _ = add_exits(window, {}, BASE + timedelta(seconds=65))
    _, completed = add_exits(window, {}, BASE + timedelta(seconds=70))
    assert completed[0]["car"] == 0


def test_multiple_intervals_and_durations_do_not_sum_hourly_rates():
    observations = [
        SegmentTrafficObservation("a", "seg", "main", BASE, 10, {"car": 2}),
        SegmentTrafficObservation(
            "a", "seg", "main", BASE + timedelta(seconds=20), 20, {"car": 4}
        ),
    ]
    result = calculate_segment_emission(
        observations,
        period_start=BASE,
        period_end=BASE + timedelta(seconds=60),
        road_length_km=0.5,
    )
    assert result["raw_counts"]["car"] == 6
    assert result["volume_per_hour"]["car"] == 720
    assert result["vkt_km_h"]["car"] == 360
    assert result["emissions"]["totals_g_h"]["CO"] == 14400
    assert result["calculation_mode"] == "flow_based_segment"
    assert result["calculation_version"] == 2
    assert set(result["emissions"]["totals_g_h"]) == set(POLLUTANTS)


def test_already_hourly_samples_are_averaged():
    observations = [
        SegmentTrafficObservation(
            "a",
            "seg",
            "main",
            BASE + timedelta(seconds=i),
            60,
            {"car": value},
            VehicleCountSemantics.VEHICLES_PER_HOUR,
        )
        for i, value in [(0, 100), (1, 200)]
    ]
    result = calculate_segment_emission(
        observations,
        period_start=BASE,
        period_end=BASE + timedelta(seconds=60),
        road_length_km=1,
    )
    assert result["volume_per_hour"]["car"] == 150


def test_flow_is_preferred_over_many_occupancy_records():
    def record(semantics):
        return SimpleNamespace(
            camera_identifier="cam",
            lane_or_stream_id="main",
            captured_at=BASE,
            observation_duration_seconds=60,
            raw_detected_count={"car": 2},
            vehicle_count_semantics=semantics,
        )

    chosen, note = pick_observations(
        [record("snapshot_occupancy")] * 100 + [record("interval_count")], "seg"
    )
    assert len(chosen) == 1
    assert chosen[0].vehicle_count_semantics == VehicleCountSemantics.INTERVAL_COUNT
    assert note


@pytest.mark.parametrize(
    "hours,bucket", [(1, "1m"), (3, "5m"), (12, "15m"), (24, "1h")]
)
def test_dynamic_bucket(hours, bucket):
    assert AnalyticsFilter(BASE, BASE + timedelta(hours=hours)).bucket()[0] == bucket


def test_filter_rejects_reversed_and_naive_ranges():
    with pytest.raises(ValueError):
        AnalyticsFilter(BASE, BASE)
    with pytest.raises(ValueError):
        AnalyticsFilter(BASE.replace(tzinfo=None), BASE + timedelta(hours=1))


def test_history_record_is_curated_with_server_side_totals():
    row = {
        "id": "1",
        "segment_id": "A",
        "segment_name": "Segment A",
        "corridor_id": "C",
        "corridor_name": "Corridor C",
        "period_start": BASE,
        "period_end": BASE + timedelta(minutes=1),
        "calculated_at": BASE + timedelta(minutes=1, seconds=2),
        "calculation_version": 2,
        "source_mode": "LIVE",
        "vehicle_count_semantics": "interval_count",
        "pollutant_totals_g_h": {p: 2000 for p in POLLUTANTS},
        "volume_per_hour": {"car": 60, "motorcycle": 30, "bus": 5, "truck": 5},
        "vkt_km_h": {"car": 30, "motorcycle": 15, "bus": 10, "truck": 10},
        "raw_counts": {},
        "source_cameras": ["cam"],
        "source_streams": ["main"],
        "source_observation_count": 1,
        "observation_duration_seconds": 60,
        "aggregation_policy": "sum_independent_streams",
        "category_pollutant_breakdown_g_h": {},
        "ahp_metadata": {"observed_at": BASE.isoformat()},
    }
    record = serialize_history(
        row, now=BASE + timedelta(minutes=2), stale_after_seconds=180
    )
    assert (
        record["total_emissions_kg_h"] == 16
    )  # 8 pollutants x 2000 g/h -> 2 kg/h each (co2eq never double-counted)
    assert record["emissions_kg_h"]["co2eq"] == pytest.approx(
        2.0 + 27.0 * 2.0 + 273.0 * 2.0
    )
    assert record["total_vehicles_per_hour"] == 100
    assert record["units"]["emissions"] == "kg/hour"
    assert record["detail"]["calculation_version"] == 2
    assert "pollutant_totals_g_h" not in record and "raw_counts" not in record


def test_fact_serializer_and_export_include_co2eq_and_preserve_nulls():
    base_row = {
        "id": "1",
        "segment_id": "A",
        "segment_name": "Segment A",
        "corridor_id": "C",
        "corridor_name": "Corridor C",
        "period_start": BASE,
        "period_end": BASE + timedelta(minutes=1),
        "calculated_at": BASE + timedelta(minutes=1, seconds=2),
        "calculation_version": 2,
        "source_mode": "LIVE",
        "vehicle_count_semantics": "interval_count",
        "pollutant_totals_g_h": {p: 1000 for p in POLLUTANTS},
        "volume_per_hour": {"car": 60, "motorcycle": 30, "bus": 5, "truck": 5},
        "vkt_km_h": {"car": 30, "motorcycle": 15, "bus": 10, "truck": 10},
        "raw_counts": {},
        "source_cameras": ["cam"],
        "source_streams": ["main"],
        "source_observation_count": 1,
        "observation_duration_seconds": 60,
        "aggregation_policy": "sum_independent_streams",
        "category_pollutant_breakdown_g_h": {},
        "ahp_metadata": {"observed_at": BASE.isoformat()},
    }
    fact = serialize_fact(
        base_row, now=BASE + timedelta(minutes=2), stale_after_seconds=180
    )
    assert fact["emissions_kg_h"]["co2eq"] == pytest.approx(301.0)
    assert "co2eq_kg_h" in EXPORT_FIELDS
    assert export_row(fact)["co2eq_kg_h"] == pytest.approx(301.0)

    legacy_row = {
        **base_row,
        "pollutant_totals_g_h": {p: 1000 for p in POLLUTANTS if p != "N2O"},
    }
    legacy_fact = serialize_fact(
        legacy_row, now=BASE + timedelta(minutes=2), stale_after_seconds=180
    )
    assert legacy_fact["emissions_kg_h"]["co2eq"] is None
    assert export_row(legacy_fact)["co2eq_kg_h"] is None


def test_vehicle_composition_is_server_side_and_null_safe():
    composition = vehicle_composition(
        {"car": 60, "motorcycle": 30, "bus": 5, "truck": 5}
    )
    assert [row["key"] for row in composition] == ["car", "motorcycle", "bus", "truck"]
    assert composition[0]["share"] == 0.6
    assert round(sum(row["share"] for row in composition), 6) == 1
    empty = vehicle_composition(
        {"car": None, "motorcycle": None, "bus": None, "truck": None}
    )
    assert all(row["share"] is None for row in empty)


def test_late_processed_old_observation_cannot_replace_newer_redis_state():
    class Redis:
        def __init__(self):
            self.values = {}

        def get(self, key):
            return self.values.get(key)

        def setex(self, key, ttl, value):
            self.values[key] = value

    redis = Redis()
    newer = {
        "observed_at": (BASE + timedelta(seconds=20)).isoformat(),
        "processed_at": (BASE + timedelta(seconds=21)).isoformat(),
    }
    older = {
        "observed_at": BASE.isoformat(),
        "processed_at": (BASE + timedelta(seconds=40)).isoformat(),
    }
    save_segment_state(redis, "seg", newer, ttl_seconds=3600)
    saved = save_segment_state(redis, "seg", older, ttl_seconds=3600)
    assert saved["observed_at"] == newer["observed_at"]


def test_history_cursor_round_trips_microseconds_and_rejects_invalid():
    ts = datetime(2026, 9, 10, 12, 34, 56, 789012, tzinfo=UTC)
    encoded = encode_history_cursor(ts)
    assert encoded == "2026-09-10T12:34:56.789012Z"
    assert decode_history_cursor(encoded) == ts
    for bad in ("not-a-timestamp", "2026-09-10T12:34:56"):
        with pytest.raises(ValueError):
            decode_history_cursor(bad)


def test_export_query_is_index_aligned_and_drops_unused_jsonb_blobs():
    filters = AnalyticsFilter(
        BASE,
        BASE + timedelta(hours=1),
        segment_id="SEG-0137",
        source_mode="ACTIVE_LIVE",
    )
    desc_sql = str(
        repository.export_query(filters, order="desc").compile(
            dialect=postgresql.dialect()
        )
    )
    asc_sql = str(
        repository.export_query(filters, order="asc").compile(
            dialect=postgresql.dialect()
        )
    )
    assert "WITH " not in desc_sql
    assert (
        "DISTINCT ON (segment_emissions.road_segment_id, segment_emissions.period_start)"
        in desc_sql
    )
    assert "segment_emissions.raw_counts" not in desc_sql
    assert "segment_emissions.category_pollutant_breakdown_g_h" not in desc_sql
    assert "AS raw_counts" in desc_sql
    assert "AS category_pollutant_breakdown_g_h" in desc_sql
    assert "segment_emissions.period_start DESC" in desc_sql
    assert "segment_emissions.period_start ASC" in asc_sql


@pytest.mark.asyncio
async def test_filtered_resolve_filters_skips_period_bounds(monkeypatch):
    async def fail_period_bounds(*_args, **_kwargs):
        raise AssertionError("period_bounds must not run when from and to are given")

    monkeypatch.setattr(repository, "period_bounds", fail_period_bounds)
    resolved = await service.resolve_filters(
        None,  # ty: ignore[invalid-argument-type]
        BASE,
        BASE + timedelta(hours=2),
        None,
        "ACTIVE_LIVE",
        True,
    )
    assert resolved.newest is False
    assert resolved.start == BASE
    assert resolved.end == BASE + timedelta(hours=2)


@pytest.mark.asyncio
async def test_export_forwards_order_escapes_formulas_and_enforces_row_cap(monkeypatch):
    seen_orders: list[str] = []
    sample_row = {
        "id": "1",
        "segment_id": "SEG-0137",
        "segment_name": '=HYPERLINK("http://evil")',
        "corridor_id": "SEG-0137",
        "corridor_name": "+Jalan Kenari",
        "period_start": BASE,
        "period_end": BASE + timedelta(minutes=1),
        "calculated_at": BASE + timedelta(minutes=1),
        "calculation_version": 2,
        "source_mode": "LIVE",
        "vehicle_count_semantics": "interval_count",
        "pollutant_totals_g_h": {p: 1000.0 for p in POLLUTANTS},
        "volume_per_hour": {"car": 60, "motorcycle": 30, "bus": 5, "truck": 5},
        "vkt_km_h": {"car": 30, "motorcycle": 15, "bus": 10, "truck": 10},
        "raw_counts": None,
        "source_cameras": ["cam"],
        "source_streams": ["main"],
        "source_observation_count": 1,
        "observation_duration_seconds": 60,
        "aggregation_policy": "sum_independent_streams",
        "category_pollutant_breakdown_g_h": None,
        "ahp_metadata": {"observed_at": BASE.isoformat()},
    }

    async def fake_stream(_db, _filters, order="desc"):
        seen_orders.append(order)
        yield sample_row

    monkeypatch.setattr(repository, "stream_history", fake_stream)
    filters = AnalyticsFilter(
        BASE,
        BASE + timedelta(hours=1),
        segment_id="SEG-0137",
        source_mode="ACTIVE_LIVE",
    )
    output = await service.export(None, filters, "csv", order="asc")  # ty: ignore[invalid-argument-type]
    try:
        text = output.read()
    finally:
        output.close()

    assert seen_orders == ["asc"]
    assert text.startswith("\ufeff")
    assert "'=HYPERLINK" in text
    assert "'+Jalan Kenari" in text
    assert (
        export_row(
            {
                "segment_name": "@cmd",
                "emissions_kg_h": {},
                "volume_per_hour": {},
                "vkt_km_h": {},
            }
        )["segment_name"]
        == "'@cmd"
    )

    monkeypatch.setattr(service, "_EXPORT_MAX", 1)

    async def fake_two_rows(_db, _filters, order="desc"):
        yield sample_row
        yield sample_row

    monkeypatch.setattr(repository, "stream_history", fake_two_rows)
    with pytest.raises(TooLarge):
        await service.export(None, filters, "csv", order="desc")  # ty: ignore[invalid-argument-type]
