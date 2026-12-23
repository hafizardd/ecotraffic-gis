from datetime import UTC, datetime, timedelta

from app.emissions.domain.camera_aggregation import (
    EmissionObservation,
    EmissionWindows,
    observe,
)
from app.emissions.repository import aggregate_row
from app.live.repository.camera_state import LatestEmissionStateStore


class _Redis:
    def __init__(self):
        self.values = {}

    def setex(self, key, _ttl_seconds, value):
        self.values[key] = value

    def get(self, key):
        return self.values.get(key)


def _observation(captured_at: datetime, *, car: int) -> EmissionObservation:
    return EmissionObservation(
        camera_id="camera-1",
        camera_database_id="12345678-1234-5678-1234-567812345678",
        job_id=f"job-{captured_at.timestamp()}",
        captured_at=captured_at,
        vehicle_counts={"car": car, "motorcycle": 2, "bus": 0, "truck": 1},
        frame_acquisition_latency_s=1,
        queue_wait_s=2,
        inference_latency_s=3,
        cycle_duration_s=6,
    )


def test_aggregate_pipeline_produces_latest_and_historical_window_records():
    start = datetime(2026, 8, 21, 12, 0, tzinfo=UTC)
    windows = EmissionWindows(window_seconds=60)
    windows, _ = observe(windows, _observation(start, car=4))
    _, update = observe(windows, _observation(start + timedelta(seconds=60), car=8))

    latest_store = LatestEmissionStateStore(_Redis(), ttl_seconds=3600)
    latest = latest_store.save(update.current)
    historical = aggregate_row(update.completed[0])

    assert latest["camera_id"] == "camera-1"
    assert str(historical["camera_id"]) == "12345678-1234-5678-1234-567812345678"
    assert latest["car"] == 8
    assert historical["car"] == 4
    assert historical["sample_count"] == 1
    assert latest["total_co_g_per_min"] > 0
    assert historical["total_co_g_per_min"] > 0
