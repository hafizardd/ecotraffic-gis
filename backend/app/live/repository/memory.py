"""Thread-safe in-memory live hub for single-container deployments (no Redis).

Used when ``REDIS_URL`` is empty (e.g. Hugging Face Spaces Free Docker where
FastAPI and the YOLO ByteTrack worker run in the same process).
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from collections import deque
from collections.abc import Callable, Coroutine
from dataclasses import dataclass, field
from typing import Any

from app.live.domain import HlsPartMeta

logger = logging.getLogger(__name__)


@dataclass
class _HlsRingBuffer:
    parts: deque[HlsPartMeta] = field(default_factory=deque)
    ts_blobs: dict[str, bytes] = field(default_factory=dict)
    box_blobs: dict[str, bytes] = field(default_factory=dict)
    discontinuity_sequence: int = 0
    updated_at: float = 0.0
    total_duration: float = 0.0


class InMemoryLiveHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._snapshots: dict[str, tuple[bytes, bytes, bytes | None, float]] = {}
        self._latest_emissions: dict[str, tuple[dict[str, Any], float]] = {}
        self._hls: dict[str, _HlsRingBuffer] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._broadcaster: Callable[[str], Coroutine[Any, Any, None]] | None = None
        self._tasks: set[asyncio.Task[None]] = set()

    def bind_broadcaster(
        self,
        loop: asyncio.AbstractEventLoop,
        broadcaster: Callable[[str], Coroutine[Any, Any, None]],
    ) -> None:
        with self._lock:
            self._loop = loop
            self._broadcaster = broadcaster

    def unbind_broadcaster(self) -> None:
        with self._lock:
            self._loop = None
            self._broadcaster = None

    def set_snapshot(
        self,
        camera_id: str,
        payload: bytes,
        published_at: float | str,
        *,
        captured_at: float | str | None = None,
        ttl_seconds: int = 180,
    ) -> None:
        pub_bytes = str(published_at).encode("utf-8")
        cap_bytes = (
            str(captured_at).encode("utf-8") if captured_at is not None else None
        )
        expires_at = time.monotonic() + max(1, ttl_seconds)
        with self._lock:
            self._snapshots[camera_id] = (payload, pub_bytes, cap_bytes, expires_at)

    def get_snapshot(
        self, camera_id: str
    ) -> tuple[bytes | None, bytes | None, bytes | None]:
        now = time.monotonic()
        with self._lock:
            entry = self._snapshots.get(camera_id)
            if entry is None:
                return None, None, None
            payload, pub_bytes, cap_bytes, expires_at = entry
            if now > expires_at:
                self._snapshots.pop(camera_id, None)
                return None, None, None
            return payload, pub_bytes, cap_bytes

    def set_latest_emission(
        self,
        camera_id: str,
        payload: dict[str, Any],
        *,
        ttl_seconds: int = 3600,
    ) -> None:
        expires_at = time.monotonic() + max(1, ttl_seconds)
        with self._lock:
            self._latest_emissions[camera_id] = (dict(payload), expires_at)

    def get_many_emissions(self, camera_ids: list[str]) -> dict[str, dict[str, Any]]:
        now = time.monotonic()
        found: dict[str, dict[str, Any]] = {}
        with self._lock:
            for cid in camera_ids:
                entry = self._latest_emissions.get(cid)
                if entry is None:
                    continue
                payload, expires_at = entry
                if now > expires_at:
                    self._latest_emissions.pop(cid, None)
                    continue
                found[cid] = dict(payload)
        return found

    def publish(self, message: str) -> None:
        with self._lock:
            loop = self._loop
            broadcaster = self._broadcaster
        if loop is None or broadcaster is None or loop.is_closed():
            return

        def _spawn() -> None:
            task = asyncio.create_task(broadcaster(message))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)

        try:
            loop.call_soon_threadsafe(_spawn)
        except RuntimeError:
            logger.debug("live_hub_publish_loop_closed")

    def publish_hls_part(
        self,
        camera_id: str,
        meta: HlsPartMeta,
        ts_bytes: bytes,
        boxes_json: bytes,
        *,
        window_seconds: float = 60.0,
    ) -> None:
        now = time.monotonic()
        with self._lock:
            ring = self._hls.get(camera_id)
            if ring is None:
                ring = _HlsRingBuffer()
                self._hls[camera_id] = ring
            ring.parts.append(meta)
            ring.ts_blobs[meta.part_id] = ts_bytes
            ring.box_blobs[meta.part_id] = boxes_json
            ring.total_duration += meta.duration
            ring.updated_at = now
            # Keep at least 3 parts when window_seconds is very small, and evict
            # oldest parts once the sliding window exceeds window_seconds.
            while len(ring.parts) > 1 and ring.total_duration > window_seconds:
                evicted = ring.parts.popleft()
                ring.total_duration = max(0.0, ring.total_duration - evicted.duration)
                ring.ts_blobs.pop(evicted.part_id, None)
                ring.box_blobs.pop(evicted.part_id, None)
                if ring.parts and ring.parts[0].discontinuity:
                    ring.discontinuity_sequence += 1

    def get_hls_manifest(
        self,
        camera_id: str,
        *,
        max_age_seconds: float = 90.0,
    ) -> tuple[list[HlsPartMeta], int] | None:
        now = time.monotonic()
        with self._lock:
            ring = self._hls.get(camera_id)
            if ring is None or not ring.parts:
                return None
            if now - ring.updated_at > max_age_seconds:
                return None
            return list(ring.parts), ring.discontinuity_sequence

    def get_hls_part_ts(self, camera_id: str, part_id: str) -> bytes | None:
        with self._lock:
            ring = self._hls.get(camera_id)
            return ring.ts_blobs.get(part_id) if ring is not None else None

    def get_hls_part_boxes(self, camera_id: str, part_id: str) -> bytes | None:
        with self._lock:
            ring = self._hls.get(camera_id)
            return ring.box_blobs.get(part_id) if ring is not None else None

    def clear(self) -> None:
        with self._lock:
            self._snapshots.clear()
            self._latest_emissions.clear()
            self._hls.clear()


live_hub = InMemoryLiveHub()
