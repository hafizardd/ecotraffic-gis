"""Failure and publication contracts independent of external services."""

from datetime import UTC, datetime
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.analytics.handler import router
from app.core.database import get_db
from app.core.errors import add_app_error_handler
from app.emissions import repository
from app.emissions.service import reconciliation
from app.emissions.service.reconciliation import ReconciliationService
from app.live.repository.memory import InMemoryLiveHub
from app.live.repository.writer import InMemoryLiveWriter, RedisLiveWriter


def test_database_outage_returns_503():
    class Unavailable:
        async def execute(self, statement):
            raise OperationalError("SELECT", {}, Exception("database unavailable"))

    async def unavailable_db():
        yield Unavailable()

    app = FastAPI()
    add_app_error_handler(app)
    app.dependency_overrides[get_db] = unavailable_db
    app.include_router(router)
    response = TestClient(app).get("/api/analytics/emissions/trend")
    assert response.status_code == 503
    assert response.json()["detail"] == "Emission analytics database unavailable"


def test_segment_publish_contains_eight_backend_rates_and_legacy_data(monkeypatch):
    rates = {p: 1.0 for p in ["tsp", "co", "nox", "so2", "hc", "co2", "ch4", "n2o"]}
    payload = {
        "segment_id": "A",
        "observed_at": "2026-09-10T00:00:00Z",
        "processed_at": "2026-09-10T00:00:01Z",
        "emissions_kg_h": rates,
    }
    monkeypatch.setattr(reconciliation, "serialize_model", lambda *_: dict(payload))
    published = []
    live = RedisLiveWriter(
        SimpleNamespace(
            get=lambda key: None,
            setex=lambda *args: None,
            publish=lambda *args: published.append(args),
        )
    )
    service = ReconciliationService(None, None, live)
    emission = SimpleNamespace(
        pollutant_totals_g_h={"CO2": 1000},
        calculated_at=datetime.now(UTC),
        vehicle_count_semantics="interval_count",
    )
    segment = SimpleNamespace(road_segment_id="A", spatial_metadata={})
    service._publish(segment, emission)
    import json

    channel, encoded = published[0]
    message = json.loads(encoded)
    assert channel == "emissions:segment:A"
    assert message["type"] == "segment_update"
    assert message["emissions_kg_h"] == message["data"]["emissions_kg_h"] == rates

    def fail(*args):
        raise ConnectionError("redis down")

    live.redis.publish = fail
    # Publishing failure is contained after the durable fact has been committed.
    service._publish(segment, emission)


def test_segment_publish_without_redis_uses_in_process_hub(monkeypatch):
    """Embedded-tracker deployments (no Redis) still push segment updates to browsers."""
    import json

    payload = {
        "segment_id": "A",
        "observed_at": "2026-09-10T00:00:00Z",
        "processed_at": "2026-09-10T00:00:01Z",
    }
    monkeypatch.setattr(reconciliation, "serialize_model", lambda *_: dict(payload))
    sent = []
    hub = InMemoryLiveHub()
    monkeypatch.setattr(hub, "publish", sent.append)
    emission = SimpleNamespace(
        pollutant_totals_g_h={"CO2": 1000},
        calculated_at=datetime.now(UTC),
        vehicle_count_semantics="interval_count",
    )
    ReconciliationService(None, None, InMemoryLiveWriter(hub))._publish(
        SimpleNamespace(road_segment_id="A", spatial_metadata={}), emission
    )
    message = json.loads(sent[0])
    assert message["type"] == "segment_update"
    assert message["segment_id"] == "A"


def test_reconciliation_skips_while_another_run_holds_the_lock(monkeypatch):
    """Tracker-inline and Celery-beat runs never write the same windows concurrently."""

    def must_not_run():
        raise AssertionError("reconciliation ran while locked")

    service = ReconciliationService(repository.SyncEmissionRepository(), None, None)
    monkeypatch.setattr(service, "_reconcile", must_not_run)
    assert repository._local_lock.acquire(blocking=False)
    try:
        assert service.reconcile()["reasons"] == {"locked": 1}
    finally:
        repository._local_lock.release()
