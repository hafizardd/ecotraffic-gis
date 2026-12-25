"""Stale-while-revalidate in-memory cache for read-only dashboard endpoints.

Dashboard queries hit a remote Postgres database (1-2 s per round trip on free
hosting) while underlying traffic aggregates change at most once per minute.
A 200 JSON response is fresh for a short TTL, then served stale for a bounded
window while one background request replaces it. Clients revalidate with ETags.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, replace
from urllib.parse import parse_qsl, urlencode

from starlette.datastructures import Headers
from starlette.middleware.gzip import GZipMiddleware

from app.core.config import settings

logger = logging.getLogger(__name__)

_SKIP_HEADERS = frozenset(
    {b"x-request-id", b"x-cache", b"date", b"server", b"etag", b"cache-control"}
)
# How long browsers may show an expired copy while they fetch a new one.
_CLIENT_STALE_SECONDS = 60


@dataclass(frozen=True, slots=True)
class CachedResponse:
    expires_at: float
    stale_until: float
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes
    etag: str
    stale_version: int = 0


@dataclass(frozen=True, slots=True)
class CacheVersion:
    """Which invalidations a response was computed after."""

    cleared: int = 0
    marked_stale: int = 0


def is_cacheable_path(path: str) -> bool:
    """Return True for read-only JSON dashboard endpoints.

    `isCacheablePath` in frontend/worker/index.ts mirrors this list.
    """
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
    """Thread-safe bounded cache with per-key async single-flight locks."""

    def __init__(
        self,
        *,
        ttl_seconds: Callable[[], float] = lambda: float(
            settings.DASHBOARD_CACHE_TTL_SECONDS
        ),
        stale_seconds: Callable[[], float] = lambda: float(
            settings.DASHBOARD_CACHE_STALE_SECONDS
        ),
        max_entries: Callable[[], int] = lambda: int(
            settings.DASHBOARD_CACHE_MAX_ENTRIES
        ),
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._stale_seconds = stale_seconds
        self._max_entries = max_entries
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: OrderedDict[str, CachedResponse] = OrderedDict()
        self._version = CacheVersion()
        self._inflight: dict[str, asyncio.Lock] = {}

    @property
    def ttl(self) -> float:
        return self._ttl_seconds()

    @property
    def version(self) -> CacheVersion:
        """Read this before computing a response, and pass it to `set`."""
        with self._lock:
            return self._version

    def seconds_fresh(self, entry: CachedResponse) -> float:
        """How long the entry stays fresh; zero once it is stale."""
        with self._lock:
            if entry.stale_version != self._version.marked_stale:
                return 0.0
        return max(0.0, entry.expires_at - self._clock())

    def get(self, key: str) -> CachedResponse | None:
        """Return the entry while it is fresh or still inside its stale window."""
        now = self._clock()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.expires_at <= now and entry.stale_until <= now:
                self._entries.pop(key, None)
                return None
            self._entries.move_to_end(key)
            return entry

    def set(
        self,
        key: str,
        headers: list[tuple[bytes, bytes]],
        body: bytes,
        version: CacheVersion,
    ) -> CachedResponse:
        """Store a response, unless the cache was cleared while it was computed."""
        now = self._clock()
        expires_at = now + self.ttl
        entry = CachedResponse(
            expires_at=expires_at,
            stale_until=expires_at + self._stale_seconds(),
            headers=tuple((k, v) for k, v in headers if k.lower() not in _SKIP_HEADERS),
            body=body,
            # Weak: the same representation may be sent gzipped or plain.
            etag=f'W/"{hashlib.sha256(body).hexdigest()[:32]}"',
        )
        max_entries = max(1, self._max_entries())
        with self._lock:
            if version != self._version:
                # Newer data landed meanwhile, so this may already be out of date.
                entry = replace(
                    entry,
                    expires_at=now,
                    stale_version=self._version.marked_stale,
                )
            else:
                entry = replace(entry, stale_version=self._version.marked_stale)
            if version.cleared == self._version.cleared:
                self._entries[key] = entry
                self._entries.move_to_end(key)
                while len(self._entries) > max_entries:
                    self._entries.popitem(last=False)
        return entry

    def mark_stale(self) -> None:
        """New data exists: keep serving entries, but refresh each on its next use."""
        with self._lock:
            self._version = replace(
                self._version, marked_stale=self._version.marked_stale + 1
            )

    def clear(self) -> None:
        """Data was removed: entries must never be served again."""
        with self._lock:
            self._version = replace(self._version, cleared=self._version.cleared + 1)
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


class DashboardGZipMiddleware(GZipMiddleware):
    """Compress dashboard JSON, exports, HLS playlists, and box timelines.

    Video streams (.ts, MJPEG) and JPEGs must pass through uncompressed.
    """

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        if (
            is_cacheable_path(path)
            or path == "/api/analytics/emissions/export"
            or (
                path.startswith("/api/cameras/")
                and (
                    path.endswith("/hls/playlist.m3u8")
                    or ("/hls/parts/" in path and path.endswith(".json"))
                )
            )
        ):
            return await super().__call__(scope, receive, send)
        return await self.app(scope, receive, send)


class ResponseCacheMiddleware:
    """Pure ASGI response cache for dashboard GET endpoints."""

    def __init__(self, app, *, cache: ResponseCache = dashboard_cache) -> None:
        self.app = app
        self.cache = cache
        # The event loop only keeps weak references to tasks.
        self._refreshes: dict[str, asyncio.Task[None]] = {}

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] != "http"
            or self.cache.ttl <= 0
            or not is_cacheable_path(scope["path"])
        ):
            return await self.app(scope, receive, send)

        if scope["method"] in ("POST", "PUT", "PATCH", "DELETE"):
            return await self._mutate(scope, receive, send)
        if scope["method"] != "GET":
            return await self.app(scope, receive, send)

        key = cache_key(scope["path"], scope.get("query_string", b""))
        cached = self.cache.get(key)
        if cached is not None:
            if self.cache.seconds_fresh(cached) > 0:
                return await self._reply(scope, send, cached, "HIT")
            if not _wants_revalidation(scope):
                self._refresh_in_background(scope, key)
                return await self._reply(scope, send, cached, "STALE")

        # Coalesce concurrent requests for the same key.
        lock = self.cache.key_lock(key)
        try:
            async with lock:
                cached = self.cache.get(key)
                if cached is not None and self.cache.seconds_fresh(cached) > 0:
                    return await self._reply(scope, send, cached, "HIT")
                await self._call_and_store(scope, receive, send, key)
        finally:
            self.cache.release_key_lock(key, lock)

    async def _mutate(self, scope, receive, send) -> None:
        status = 500

        async def track_status(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        await self.app(scope, receive, track_status)
        if status < 400:
            self.cache.clear()

    def _refresh_in_background(self, scope, key: str) -> None:
        if key in self._refreshes:
            return
        # Routing writes to the scope, and the current request still uses it.
        task = asyncio.create_task(self._refresh(dict(scope), key))
        self._refreshes[key] = task
        task.add_done_callback(lambda _: self._refreshes.pop(key, None))

    async def _refresh(self, scope, key: str) -> None:
        body_read = False

        async def receive():
            nonlocal body_read
            if body_read:
                # Nobody is connected, so there is no disconnect to report either.
                await asyncio.Future()
            body_read = True
            return {"type": "http.request", "body": b"", "more_body": False}

        async def discard(message):
            pass

        lock = self.cache.key_lock(key)
        try:
            async with lock:
                cached = self.cache.get(key)
                if cached is None or self.cache.seconds_fresh(cached) <= 0:
                    await self._call_and_store(scope, receive, discard, key)
        except Exception:
            logger.warning("dashboard_cache_refresh_failed", exc_info=True)
        finally:
            self.cache.release_key_lock(key, lock)

    async def _call_and_store(self, scope, receive, send, key: str) -> None:
        version = self.cache.version
        headers: list[tuple[bytes, bytes]] = []
        chunks: list[bytes] = []
        cacheable = False

        async def capture_send(message):
            nonlocal headers, cacheable
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                content_type = Headers(raw=headers).get("content-type", "")
                cacheable = message["status"] == 200 and content_type.startswith(
                    "application/json"
                )
                if not cacheable:
                    await send(
                        {**message, "headers": [*headers, (b"x-cache", b"MISS")]}
                    )
            elif cacheable and message["type"] == "http.response.body":
                # The ETag header needs the whole body before anything is sent.
                chunks.append(message.get("body", b""))
                if not message.get("more_body", False):
                    entry = self.cache.set(key, headers, b"".join(chunks), version)
                    await self._reply(scope, send, entry, "MISS")
            else:
                await send(message)

        await self.app(scope, receive, capture_send)

    async def _reply(self, scope, send, entry: CachedResponse, state: str) -> None:
        fresh = math.ceil(self.cache.seconds_fresh(entry))
        not_modified = _etag_matches(scope, entry.etag)
        # A stale copy may be stored but must be checked again before reuse.
        cache_control = (
            f"public, max-age={fresh}, stale-while-revalidate={_CLIENT_STALE_SECONDS}"
            if fresh
            else "no-cache"
        )
        headers = [
            (name, value)
            for name, value in entry.headers
            if not (not_modified and name.lower().startswith(b"content-"))
        ]
        headers += [
            (b"cache-control", cache_control.encode()),
            (b"etag", entry.etag.encode()),
            # CORS headers are only added for requests that have an Origin.
            (b"vary", b"Origin"),
            (b"x-cache", state.encode()),
        ]
        await send(
            {
                "type": "http.response.start",
                "status": 304 if not_modified else 200,
                "headers": headers,
            }
        )
        await send(
            {
                "type": "http.response.body",
                "body": b"" if not_modified else entry.body,
                "more_body": False,
            }
        )


def _wants_revalidation(scope) -> bool:
    """True when the client refuses a stale copy, as `fetch(cache: "no-cache")` does."""
    directives = Headers(scope=scope).get("cache-control", "").lower().split(",")
    return any(item.strip() in ("no-cache", "max-age=0") for item in directives)


def _etag_matches(scope, etag: str) -> bool:
    candidates = Headers(scope=scope).get("if-none-match", "").split(",")
    opaque = etag.removeprefix("W/")
    return any(
        item.strip() == "*" or item.strip().removeprefix("W/") == opaque
        for item in candidates
    )
