"""Tests for the short-TTL in-memory dashboard response cache."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import PlainTextResponse

from app.core.cache import (
    DashboardGZipMiddleware,
    ResponseCache,
    ResponseCacheMiddleware,
    is_cacheable_path,
)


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
        ttl_seconds=lambda: 10.0,
        stale_seconds=lambda: 20.0,
        max_entries=lambda: 8,
        clock=lambda: now[0],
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

        # Past the TTL (10 s) and the stale window (20 s).
        now[0] += 31.0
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


SUMMARY = "/api/emissions/summary"


def _client(app):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    )


@pytest.mark.asyncio
async def test_expired_entry_is_served_at_once_and_refreshed_in_background():
    now = [100.0]
    cache = ResponseCache(
        ttl_seconds=lambda: 10.0, stale_seconds=lambda: 300.0, clock=lambda: now[0]
    )
    app, calls = _make_app(cache)
    async with _client(app) as client:
        await client.get(SUMMARY)
        now[0] += 11.0
        stale = await asyncio.gather(*(client.get(SUMMARY) for _ in range(4)))
        assert {r.headers["x-cache"] for r in stale} == {"STALE"}
        assert all(r.json() == {"count": 1} for r in stale)
        assert all(r.headers["cache-control"] == "no-cache" for r in stale)

        await asyncio.sleep(0.1)
        assert calls["summary"] == 2
        fresh = await client.get(SUMMARY)
        assert fresh.headers["x-cache"] == "HIT" and fresh.json() == {"count": 2}


@pytest.mark.asyncio
async def test_new_data_is_stale_for_readers_and_awaited_by_revalidations():
    cache = ResponseCache(ttl_seconds=lambda: 15.0, stale_seconds=lambda: 300.0)
    app, _ = _make_app(cache)
    async with _client(app) as client:
        await client.get(SUMMARY)
        cache.mark_stale()
        assert (await client.get(SUMMARY)).headers["x-cache"] == "STALE"
        await asyncio.sleep(0.1)

        cache.mark_stale()
        revalidated = await client.get(SUMMARY, headers={"Cache-Control": "max-age=0"})
        assert revalidated.headers["x-cache"] == "MISS"
        assert revalidated.json() == {"count": 3}


@pytest.mark.asyncio
@pytest.mark.parametrize("deleted", [True, False])
async def test_response_computed_before_an_invalidation_is_not_fresh_after(deleted):
    cache = ResponseCache(ttl_seconds=lambda: 15.0, stale_seconds=lambda: 300.0)
    app, _ = _make_app(cache)
    async with _client(app) as client:
        pending = asyncio.create_task(client.get(SUMMARY))
        await asyncio.sleep(0.01)
        cache.clear() if deleted else cache.mark_stale()
        assert (await pending).json() == {"count": 1}
        after = await client.get(SUMMARY)
        assert after.headers["x-cache"] == ("MISS" if deleted else "STALE")


@pytest.mark.asyncio
async def test_failed_refresh_keeps_the_stale_entry():
    now = [100.0]
    cache = ResponseCache(
        ttl_seconds=lambda: 10.0, stale_seconds=lambda: 300.0, clock=lambda: now[0]
    )
    app = FastAPI()
    app.add_middleware(ResponseCacheMiddleware, cache=cache)
    calls = 0

    @app.get(SUMMARY)
    async def summary():
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("database down")
        return {"count": calls}

    async with _client(app) as client:
        await client.get(SUMMARY)
        now[0] += 11.0
        for expected_calls in (2, 3):
            stale = await client.get(SUMMARY)
            assert stale.headers["x-cache"] == "STALE" and stale.json() == {"count": 1}
            await asyncio.sleep(0.01)
            assert calls == expected_calls
        assert (await client.get(SUMMARY)).json() == {"count": 3}


@pytest.mark.asyncio
async def test_unrelated_posts_do_not_empty_the_cache():
    cache = ResponseCache(ttl_seconds=lambda: 15.0)
    app, _ = _make_app(cache)

    @app.post("/api/telemetry")
    async def telemetry():
        return {}

    async with _client(app) as client:
        await client.get(SUMMARY)
        await client.post("/api/telemetry")
        assert (await client.get(SUMMARY)).headers["x-cache"] == "HIT"


@pytest.mark.asyncio
async def test_etag_revalidation_and_caching_headers():
    now = [100.0]
    cache = ResponseCache(ttl_seconds=lambda: 15.0, clock=lambda: now[0])
    app, _ = _make_app(cache)
    async with _client(app) as client:
        first = await client.get(SUMMARY)
        assert (
            first.headers["cache-control"]
            == "public, max-age=15, stale-while-revalidate=60"
        )
        assert "Origin" in first.headers["vary"]
        now[0] += 5.0
        same = await client.get(
            SUMMARY, headers={"If-None-Match": f'"other", {first.headers["etag"]}'}
        )
        assert same.status_code == 304 and same.content == b""
        assert same.headers["etag"] == first.headers["etag"]
        # The browser may only add what is left of the server's own TTL.
        assert same.headers["cache-control"].startswith("public, max-age=10,")
        assert "content-length" not in same.headers
        changed = await client.get(SUMMARY, headers={"If-None-Match": '"other"'})
        assert changed.status_code == 200


@pytest.mark.asyncio
async def test_gzip_covers_dashboard_json_but_never_streams():
    app = FastAPI()
    app.add_middleware(
        ResponseCacheMiddleware, cache=ResponseCache(ttl_seconds=lambda: 15.0)
    )
    app.add_middleware(DashboardGZipMiddleware)

    @app.get(SUMMARY)
    async def summary():
        return {"text": "x" * 5000}

    @app.get("/api/cameras/cam/tracked.mjpg")
    async def frames():
        return PlainTextResponse("x" * 5000, media_type="multipart/x-mixed-replace")

    export_calls = 0

    @app.get("/api/analytics/emissions/export")
    async def export_csv():
        nonlocal export_calls
        export_calls += 1
        return PlainTextResponse(
            f"col\n{'a' * 4000}\n{export_calls}", media_type="text/csv"
        )

    async with _client(app) as client:
        for state in ("MISS", "HIT"):
            response = await client.get(SUMMARY)
            assert response.headers["x-cache"] == state
            assert response.headers["content-encoding"] == "gzip"
            assert int(response.headers["content-length"]) < 500
            assert response.json() == {"text": "x" * 5000}
        stream = await client.get("/api/cameras/cam/tracked.mjpg")
        assert "content-encoding" not in stream.headers
        # Exports are compressed by DashboardGZipMiddleware but never cached.
        e1 = await client.get("/api/analytics/emissions/export")
        e2 = await client.get("/api/analytics/emissions/export")
        assert e1.headers["content-encoding"] == "gzip"
        assert "x-cache" not in e1.headers
        assert "x-cache" not in e2.headers
        assert export_calls == 2


@pytest.mark.asyncio
async def test_middlewares_pass_lifespan_scopes_without_path():
    """ASGI lifespan scopes carry no 'path'; middlewares must pass them through."""
    seen: list[str] = []

    async def inner(scope, receive, send):
        seen.append(scope["type"])

    wrapped = ResponseCacheMiddleware(
        DashboardGZipMiddleware(inner),
        cache=ResponseCache(ttl_seconds=lambda: 15.0),
    )

    async def noop_receive():
        return {"type": "lifespan.startup"}

    async def noop_send(_message):
        pass

    await wrapped(
        {"type": "lifespan", "asgi": {"version": "3.0"}}, noop_receive, noop_send
    )
    assert seen == ["lifespan"]
