import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from app.emissions.domain.camera_aggregation import EMISSION_RATE_FIELDS
from app.emissions.schema import EmissionSummaryResponse
from app.emissions.service.emission import camera_history, summary


def test_summary_preserves_fractional_aggregated_vehicle_counts():
    response = EmissionSummaryResponse(
        total_cameras_active=1,
        **{field: 0.0 for field in EMISSION_RATE_FIELDS},
        total_co2eq_g_per_min=0.0,
        total_co2eq_kg_per_hr=0.0,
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

    response = await summary(_SummaryDB(uuid.uuid4(), aggregate))

    assert response.total_cameras_active == 1
    assert response.active_cameras == 1
    assert response.live_cameras == 1
    assert response.historical_cameras == 0
    assert response.by_vehicle.car == 4
    assert response.by_vehicle.truck == 1
    assert response.total_co2_g_per_min == 10.0
    assert response.total_co2eq_g_per_min == 3010.0
    assert response.total_co2eq_kg_per_hr == 3010.0
    assert response.last_updated == now
    assert response.latest_observation_at == now
    assert response.freshness_status == "fresh"
    assert response.fresh_camera_states == 1
    assert response.stale_camera_states == 0


@pytest.mark.asyncio
async def test_summary_without_the_camera_is_inactive_not_citywide():
    response = await summary(_SummaryDB(None))

    assert response.total_cameras_active == 0
    assert response.active_cameras == 0
    assert response.historical_cameras == 0
    assert response.last_updated is None
    assert response.freshness_status == "unknown"
    assert response.total_co2eq_g_per_min == 0.0
    assert response.total_co2eq_kg_per_hr == 0.0


@pytest.mark.asyncio
async def test_camera_history_derives_co2eq_without_db_columns(monkeypatch):
    now = datetime.now(UTC)
    camera = SimpleNamespace(id=uuid.uuid4(), camera_id="atcs_balaikota_timur")
    row = SimpleNamespace(
        id=uuid.uuid4(),
        timestamp=now,
        car=2.0,
        motorcycle=5.0,
        bus=0.0,
        truck=0.0,
        **{field: 1.0 for field in EMISSION_RATE_FIELDS},
        cycle_duration_s=0.25,
    )

    async def fake_get(_db, _camera_id):
        return camera

    async def fake_list(_db, _camera_pk, _limit):
        return [row]

    monkeypatch.setattr(
        "app.emissions.service.emission.camera_repository.get", fake_get
    )
    monkeypatch.setattr(
        "app.emissions.service.emission.repository.list_camera_history", fake_list
    )

    response = await camera_history(None, "atcs_balaikota_timur", 50)  # ty: ignore[invalid-argument-type]

    assert response.total_records == 1
    assert response.emissions[0].total_co2eq_g_per_min == pytest.approx(301.0)
    assert response.emissions[0].total_co2eq_kg_per_hr == pytest.approx(301.0)
