import asyncio

import pytest

from app.core.config import Settings
from app.live.repository.memory import InMemoryLiveHub


def test_live_hub_snapshots_and_emissions_roundtrip():
    hub = InMemoryLiveHub()
    hub.set_snapshot(
        "atcs_balaikota_timur",
        b"jpeg-bytes",
        1234.5,
        captured_at=1210.0,
        ttl_seconds=60,
    )
    payload, published_at, captured_at = hub.get_snapshot("atcs_balaikota_timur")
    assert payload == b"jpeg-bytes"
    assert published_at == b"1234.5"
    assert captured_at == b"1210.0"

    hub.set_latest_emission(
        "atcs_balaikota_timur", {"camera_id": "atcs_balaikota_timur", "car": 4}
    )
    found = hub.get_many_emissions(["atcs_balaikota_timur", "missing"])
    assert list(found.keys()) == ["atcs_balaikota_timur"]
    assert found["atcs_balaikota_timur"]["car"] == 4


@pytest.mark.asyncio
async def test_live_hub_publish_schedules_broadcaster():
    hub = InMemoryLiveHub()
    received: list[str] = []

    async def broadcast(msg: str) -> None:
        received.append(msg)

    hub.bind_broadcaster(asyncio.get_running_loop(), broadcast)
    hub.publish('{"type":"track_update"}')
    await asyncio.sleep(0.05)
    assert received == ['{"type":"track_update"}']
    hub.unbind_broadcaster()


def test_settings_defaults_for_single_live_camera_and_hf_spaces(monkeypatch):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setenv("SPACE_ID", "hafizardd/ecotraffic-gis")
    cfg = Settings(_env_file=None)
    assert cfg.track_cams_list == ["atcs_balaikota_timur"]
    assert cfg.should_run_embedded_tracker is True

    monkeypatch.setenv("VERCEL", "1")
    assert cfg.should_run_embedded_tracker is False
