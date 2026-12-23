from datetime import UTC, datetime, timedelta

import pytest

from app.emissions.domain.camera_aggregation import (
    EmissionObservation,
    EmissionWindows,
    LateEmissionObservation,
    flush_all,
    flush_expired,
    observe,
    preview,
)
from app.emissions.domain.fuel_model import calculate_emission

BASE_TIME = datetime(2026, 8, 21, 12, 0, tzinfo=UTC)


def _observation(
    *,
    camera_id: str = "camera-1",
    captured_at: datetime = BASE_TIME,
    car: int = 0,
    motorcycle: int = 0,
    bus: int = 0,
    truck: int = 0,
) -> EmissionObservation:
    return EmissionObservation(
        camera_id=camera_id,
        camera_database_id=f"database-{camera_id}",
        job_id=f"job-{camera_id}-{captured_at.timestamp()}",
        captured_at=captured_at,
        vehicle_counts={
            "car": car,
            "motorcycle": motorcycle,
            "bus": bus,
            "truck": truck,
        },
        frame_acquisition_latency_s=1,
        queue_wait_s=2,
        inference_latency_s=3,
        cycle_duration_s=4,
    )


def test_repeated_snapshots_are_averaged_instead_of_summed():
    windows = EmissionWindows(window_seconds=60)

    windows, _ = observe(windows, _observation(car=5, motorcycle=2))
    windows, update = observe(
        windows,
        _observation(
            captured_at=BASE_TIME + timedelta(seconds=20),
            car=5,
            motorcycle=2,
        ),
    )

    assert update.current.sample_count == 2
    assert update.current.mean_vehicle_counts == {
        "car": 5,
        "motorcycle": 2,
        "bus": 0,
        "truck": 0,
    }
    assert (
        update.current.emission["total_co_g_per_min"]
        == calculate_emission({"car": 5, "motorcycle": 2})["total_co_g_per_min"]
    )


def test_aggregate_rate_is_recalculated_from_mean_snapshot_counts():
    windows = EmissionWindows(window_seconds=60)
    windows, _ = observe(windows, _observation(car=2, bus=1))

    windows, update = observe(
        windows,
        _observation(
            captured_at=BASE_TIME + timedelta(seconds=30),
            car=8,
            bus=3,
        ),
    )

    assert update.current.mean_vehicle_counts["car"] == 5
    assert update.current.mean_vehicle_counts["bus"] == 2
    expected = calculate_emission({"car": 5, "bus": 2})
    assert (
        update.current.emission["total_nox_g_per_min"]
        == expected["total_nox_g_per_min"]
    )
    assert (
        update.current.emission["total_tsp_kg_per_hr"]
        == expected["total_tsp_kg_per_hr"]
    )


def test_new_camera_window_finalizes_only_that_cameras_previous_window():
    windows = EmissionWindows(window_seconds=60)
    windows, _ = observe(windows, _observation(camera_id="camera-a", car=2))
    windows, _ = observe(
        windows,
        _observation(
            camera_id="camera-b",
            captured_at=BASE_TIME + timedelta(seconds=10),
            truck=4,
        ),
    )

    windows, update = observe(
        windows,
        _observation(
            camera_id="camera-a",
            captured_at=BASE_TIME + timedelta(seconds=61),
            car=6,
        ),
    )

    assert [item.camera_id for item in update.completed] == ["camera-a"]
    assert update.completed[0].period_start == BASE_TIME
    assert update.completed[0].period_end == BASE_TIME + timedelta(seconds=60)
    assert update.current.period_start == BASE_TIME + timedelta(seconds=60)
    assert preview(windows, "camera-b").sample_count == 1

    _, camera_b_update = observe(
        windows,
        _observation(
            camera_id="camera-b",
            captured_at=BASE_TIME + timedelta(seconds=40),
            truck=2,
        ),
    )
    assert camera_b_update.current.sample_count == 2


def test_explicit_watermark_flushes_expired_windows_and_rejects_late_data():
    windows = EmissionWindows(window_seconds=60)
    windows, _ = observe(windows, _observation(car=3))

    windows, completed = flush_expired(windows, BASE_TIME + timedelta(seconds=60))

    assert len(completed) == 1
    assert completed[0].sample_count == 1
    with pytest.raises(LateEmissionObservation, match="already finalized"):
        observe(
            windows, _observation(captured_at=BASE_TIME + timedelta(seconds=30), car=9)
        )


def test_many_observations_fold_into_one_window():
    windows = EmissionWindows(window_seconds=60)
    observations = [
        _observation(
            captured_at=BASE_TIME + timedelta(milliseconds=index),
            car=index % 5,
        )
        for index in range(100)
    ]

    for observation in observations:
        windows, _ = observe(windows, observation)

    latest = preview(windows, "camera-1")
    assert latest.sample_count == 100
    assert latest.mean_vehicle_counts["car"] == 2


def test_normalized_payload_documents_snapshot_mean_semantics():
    windows = EmissionWindows(window_seconds=60)
    _, update = observe(windows, _observation(car=3))

    payload = update.current.to_payload()

    assert payload["period_start"] == BASE_TIME.isoformat()
    assert payload["period_end"] == (BASE_TIME + timedelta(seconds=60)).isoformat()
    assert payload["aggregation_method"] == "arithmetic_mean_of_snapshot_counts"
    assert payload["vehicle_count_semantics"] == "mean_observed_snapshot_count"
    assert payload["vehicle_count"]["car"] == 3
    assert set(payload["emission"]) == {
        "total_tsp_g_per_min",
        "total_tsp_kg_per_hr",
        "total_nox_g_per_min",
        "total_nox_kg_per_hr",
        "total_so2_g_per_min",
        "total_so2_kg_per_hr",
        "total_hc_g_per_min",
        "total_hc_kg_per_hr",
        "total_co_g_per_min",
        "total_co_kg_per_hr",
        "total_co2_g_per_min",
        "total_co2_kg_per_hr",
        "total_ch4_g_per_min",
        "total_ch4_kg_per_hr",
        "total_n2o_g_per_min",
        "total_n2o_kg_per_hr",
    }
    assert payload["mean_queue_wait_s"] == 2
    assert payload["mean_inference_latency_s"] == 3


def test_flush_all_finalizes_partial_windows_deterministically():
    windows = EmissionWindows(window_seconds=60)
    windows, _ = observe(windows, _observation(camera_id="camera-b", truck=2))
    windows, _ = observe(windows, _observation(camera_id="camera-a", car=1))

    windows, completed = flush_all(windows)

    assert [item.camera_id for item in completed] == ["camera-a", "camera-b"]
    assert preview(windows, "camera-a") is None
    assert preview(windows, "camera-b") is None


def test_observation_requires_aware_timestamp_and_valid_counts():
    with pytest.raises(ValueError, match="timezone-aware"):
        _observation(captured_at=datetime(2026, 8, 21, 12, 0))
    with pytest.raises(ValueError, match="finite and non-negative"):
        _observation(car=-1)
