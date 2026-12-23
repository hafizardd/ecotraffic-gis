"""Tests for the short-TTL in-memory dashboard response cache."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import PlainTextResponse

from app.core.cache import ResponseCache, ResponseCacheMiddleware, is_cacheable_path


def test_cacheable_path_rules():
    assert is_cacheable_path("/api/cameras")
    assert is_cacheable_path("/api/cameras/atcs_balaikota_timur")
    assert is_cacheable_path("/api/cameras/atcs_balaikota_timur/emissions")
    assert is_cacheable_path("/api/emissions/summary")
    assert is_cacheable_path("/api/emissions/map")
    assert is_cacheable_path("/api/emissions/SEG-0137")
    assert is_cacheable_path("/api/analytics/emissions/latest")
    assert is_cacheable_path("/api/analytics/emissions/trend")
    assert is_cacheable_path("/api/segments/geojson")

    # Streams, snapshots, exports, health, and chat are never cached here.
    assert not is_cacheable_path("/api/cameras/atcs_balaikota_timur/tracked.mjpg")
    assert not is_cacheable_path("/api/cameras/atcs_balaikota_timur/snapshot")
    assert not is_cacheable_path("/api/cameras/atcs_balaikota_timur/tracks")
    assert not is_cacheable_path("/api/cameras/atcs_balaikota_timur/live/playlist.m3u8")
    assert not is_cacheable_path("/api/analytics/emissions/export")
    assert not is_cacheable_path("/health")
    assert not is_cacheable_path("/api/bangjo/chat")


def _make_app(cache: ResponseCache):
    app = FastAPI()
    app.add_middleware(ResponseCacheMiddleware, cache=cache)
    calls = {"summary": 0, "trend": 0, "text": 0}

    @app.get("/api/emissions/summary")
    async def summary():
        calls["summary"] += 1
        await asyncio.sleep(0.02)
        return {"count": calls["summary"]}

    @app.get("/api/analytics/emissions/trend")
    async def trend(a: str = "", b: str = ""):
        calls["trend"] += 1
        return {"a": a, "b": b, "calls": calls["trend"]}

    @app.get("/api/analytics/emissions/latest")
    async def latest_plain():
        calls["text"] += 1
        return PlainTextResponse("not json")

    @app.delete("/api/analytics/emissions/history")
    async def delete_history():
        return {"deleted": 1}

    return app, calls


@pytest.mark.asyncio
async def test_caches_json_normalizes_query_and_expires():
    now = [100.0]
    cache = ResponseCache(
        ttl_seconds=lambda: 10.0, max_entries=lambda: 8, clock=lambda: now[0]
    )
    app, calls = _make_app(cache)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r1 = await client.get("/api/analytics/emissions/trend?b=2&a=1")
        r2 = await client.get("/api/analytics/emissions/trend?a=1&b=2")
        assert r1.status_code == 200 and r1.headers["x-cache"] == "MISS"
        assert r2.status_code == 200 and r2.headers["x-cache"] == "HIT"
        assert r1.json() == r2.json() == {"a": "1", "b": "2", "calls": 1}
        assert calls["trend"] == 1

        now[0] += 11.0
        r3 = await client.get("/api/analytics/emissions/trend?a=1&b=2")
        assert r3.headers["x-cache"] == "MISS"
        assert r3.json()["calls"] == 2


@pytest.mark.asyncio
async def test_coalesces_concurrent_requests_and_clears_on_mutation():
    cache = ResponseCache(ttl_seconds=lambda: 15.0, max_entries=lambda: 16)
    app, calls = _make_app(cache)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        responses = await asyncio.gather(
            *(client.get("/api/emissions/summary") for _ in range(5))
        )
        assert calls["summary"] == 1
        assert all(r.json() == {"count": 1} for r in responses)
        assert sum(r.headers["x-cache"] == "MISS" for r in responses) == 1
        assert sum(r.headers["x-cache"] == "HIT" for r in responses) == 4

        # Non-JSON responses are never cached.
        t1 = await client.get("/api/analytics/emissions/latest")
        t2 = await client.get("/api/analytics/emissions/latest")
        assert t1.text == "not json" and t2.text == "not json"
        assert calls["text"] == 2

        # A successful DELETE invalidates cached GET responses.
        deleted = await client.delete("/api/analytics/emissions/history")
        assert deleted.status_code == 200
        after = await client.get("/api/emissions/summary")
        assert after.headers["x-cache"] == "MISS"
        assert after.json() == {"count": 2}
