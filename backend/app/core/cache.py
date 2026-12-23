"""Short-TTL in-memory HTTP response cache for read-only dashboard endpoints.

Dashboard queries hit a remote Postgres database (1-2 s per round trip on free
hosting) while underlying traffic aggregates change at most once per minute.
Caching 200 JSON responses in memory with single-flight coalescing cuts repeat
and concurrent dashboard requests to sub-millisecond server time.
"""

from __future__ import annotations

import asyncio
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode

from app.core.config import settings

_SKIP_HEADERS = frozenset({b"x-request-id", b"x-cache", b"date", b"server"})


@dataclass(frozen=True, slots=True)
class CachedResponse:
    expires_at: float
    status: int
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes


def is_cacheable_path(path: str) -> bool:
    """Return True for read-only JSON dashboard endpoints."""
    if path == "/api/cameras":
        return True
    if path.startswith("/api/cameras/"):
        parts = path.removeprefix("/api/cameras/").split("/")
        # Cache /api/cameras/{id} and /api/cameras/{id}/emissions,
        # never /live/*, /tracked.mjpg, /snapshot, or /tracks.
        return len(parts) == 1 or (len(parts) == 2 and parts[1] == "emissions")
    if path.startswith("/api/emissions/"):
        return True
    if path.startswith("/api/segments/"):
        return True
    if path.startswith("/api/analytics/emissions/"):
        return not path.endswith("/export")
    return False


def cache_key(path: str, query_bytes: bytes) -> str:
    if not query_bytes:
        return path
    pairs = sorted(parse_qsl(query_bytes.decode("latin-1"), keep_blank_values=True))
    return f"{path}?{urlencode(pairs)}"


class ResponseCache:
    """Thread-safe bounded TTL cache with per-key async single-flight locks."""

    def __init__(
        self,
        *,
        ttl_seconds: Callable[[], float] = lambda: float(
            settings.DASHBOARD_CACHE_TTL_SECONDS
        ),
        max_entries: Callable[[], int] = lambda: int(
            settings.DASHBOARD_CACHE_MAX_ENTRIES
        ),
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: OrderedDict[str, CachedResponse] = OrderedDict()
        self._inflight: dict[str, asyncio.Lock] = {}

    @property
    def ttl(self) -> float:
        return self._ttl_seconds()

    def get(self, key: str) -> CachedResponse | None:
        now = self._clock()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.expires_at <= now:
                self._entries.pop(key, None)
                return None
            self._entries.move_to_end(key)
            return entry

    def set(
        self,
        key: str,
        status: int,
        headers: list[tuple[bytes, bytes]],
        body: bytes,
    ) -> None:
        ttl = self.ttl
        if ttl <= 0:
            return
        cleaned = tuple((k, v) for k, v in headers if k.lower() not in _SKIP_HEADERS)
        entry = CachedResponse(
            expires_at=self._clock() + ttl,
            status=status,
            headers=cleaned,
            body=body,
        )
        max_entries = max(1, self._max_entries())
        with self._lock:
            self._entries[key] = entry
            self._entries.move_to_end(key)
            while len(self._entries) > max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def key_lock(self, key: str) -> asyncio.Lock:
        lock = self._inflight.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._inflight[key] = lock
        return lock

    def release_key_lock(self, key: str, lock: asyncio.Lock) -> None:
        if not lock.locked() and self._inflight.get(key) is lock:
            self._inflight.pop(key, None)


dashboard_cache = ResponseCache()


class ResponseCacheMiddleware:
    """Pure ASGI response cache for dashboard GET endpoints."""

    def __init__(self, app, *, cache: ResponseCache = dashboard_cache) -> None:
        self.app = app
        self.cache = cache

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or self.cache.ttl <= 0:
            return await self.app(scope, receive, send)

        method = scope["method"]
        path = scope["path"]

        if method in ("POST", "PUT", "PATCH", "DELETE") and path.startswith("/api/"):
            status = 500

            async def track_mutation(message):
                nonlocal status
                if message["type"] == "http.response.start":
                    status = message["status"]
                await send(message)

            await self.app(scope, receive, track_mutation)
            if status < 400:
                self.cache.clear()
            return

        if method != "GET" or not is_cacheable_path(path):
            return await self.app(scope, receive, send)

        key = cache_key(path, scope.get("query_string", b""))
        cached = self.cache.get(key)
        if cached is not None:
            await self._send_cached(send, cached)
            return

        # Coalesce concurrent requests for the same uncached key.
        lock = self.cache.key_lock(key)
        try:
            async with lock:
                cached = self.cache.get(key)
                if cached is not None:
                    await self._send_cached(send, cached)
                    return
                await self._call_and_store(scope, receive, send, key)
        finally:
            self.cache.release_key_lock(key, lock)

    async def _call_and_store(self, scope, receive, send, key: str) -> None:
        status = 500
        headers: list[tuple[bytes, bytes]] = []
        chunks: list[bytes] = []
        cacheable = False

        async def capture_send(message):
            nonlocal status, headers, cacheable
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = list(message.get("headers", []))
                content_type = {k.lower(): v for k, v in headers}.get(
                    b"content-type", b""
                )
                cacheable = status == 200 and content_type.startswith(
                    b"application/json"
                )
                out_headers = [*headers, (b"x-cache", b"MISS")]
                message = {**message, "headers": out_headers}
            elif message["type"] == "http.response.body" and cacheable:
                body = message.get("body", b"")
                if body:
                    chunks.append(body)
                if not message.get("more_body", False):
                    self.cache.set(key, status, headers, b"".join(chunks))
            await send(message)

        await self.app(scope, receive, capture_send)

    @staticmethod
    async def _send_cached(send, entry: CachedResponse) -> None:
        headers = [*entry.headers, (b"x-cache", b"HIT")]
        await send(
            {
                "type": "http.response.start",
                "status": entry.status,
                "headers": headers,
            }
        )
        await send(
            {
                "type": "http.response.body",
                "body": entry.body,
                "more_body": False,
            }
        )
