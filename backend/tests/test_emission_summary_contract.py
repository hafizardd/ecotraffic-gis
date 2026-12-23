import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from app.cameras.repository import CameraRepository
from app.emissions.domain.camera_aggregation import EMISSION_RATE_FIELDS
from app.emissions.repository import EmissionRepository
from app.emissions.schema import EmissionSummaryResponse
from app.emissions.service.emission import EmissionService


def test_summary_preserves_fractional_aggregated_vehicle_counts():
    response = EmissionSummaryResponse(
        total_cameras_active=1,
        **{field: 0.0 for field in EMISSION_RATE_FIELDS},
        by_vehicle={
            "car": 3.53254,
            "motorcycle": 0.11558,
            "bus": 0.85276,
            "truck": 0.39107,
        },
        last_updated=None,
    )

    assert response.by_vehicle.car == pytest.approx(3.53254)
    assert response.by_vehicle.motorcycle == pytest.approx(0.11558)
    assert response.by_vehicle.bus == pytest.approx(0.85276)
    assert response.by_vehicle.truck == pytest.approx(0.39107)
    assert response.historical_cameras == 0


def _service(db):
    return EmissionService(EmissionRepository(db), CameraRepository(db), None, None)


class _Scalar:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value


class _SummaryDB:
    def __init__(self, *results):
        self._results = iter(results)

    async def execute(self, statement):
        return _Scalar(next(self._results))


@pytest.mark.asyncio
async def test_summary_is_the_single_active_camera_latest_aggregate():
    now = datetime.now(UTC)
    aggregate = SimpleNamespace(
        period_end=now,
        car=4,
        motorcycle=2,
        bus=1,
        truck=1,
        **{field: 10.0 for field in EMISSION_RATE_FIELDS},
    )

    response = await _service(_SummaryDB(uuid.uuid4(), aggregate)).summary()

    assert response.total_cameras_active == 1
    assert response.active_cameras == 1
    assert response.live_cameras == 1
    assert response.historical_cameras == 0
    assert response.by_vehicle.car == 4
    assert response.by_vehicle.truck == 1
    assert response.total_co2_g_per_min == 10.0
    assert response.last_updated == now
    assert response.latest_observation_at == now
    assert response.freshness_status == "fresh"
    assert response.fresh_camera_states == 1
    assert response.stale_camera_states == 0


@pytest.mark.asyncio
async def test_summary_without_the_camera_is_inactive_not_citywide():
    response = await _service(_SummaryDB(None)).summary()

    assert response.total_cameras_active == 0
    assert response.active_cameras == 0
    assert response.historical_cameras == 0
    assert response.last_updated is None
    assert response.freshness_status == "unknown"
