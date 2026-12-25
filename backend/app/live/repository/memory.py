"""Thread-safe in-memory live hub for single-container deployments (no Redis).

Used when ``REDIS_URL`` is empty (e.g. Hugging Face Spaces Free Docker where
FastAPI and the YOLO ByteTrack worker run in the same process).
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from collections.abc import Callable, Coroutine
from typing import Any

logger = logging.getLogger(__name__)


class InMemoryLiveHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._snapshots: dict[str, tuple[bytes, bytes, bytes | None, float]] = {}
        self._latest_emissions: dict[str, tuple[dict[str, Any], float]] = {}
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

    def clear(self) -> None:
        with self._lock:
            self._snapshots.clear()
            self._latest_emissions.clear()


live_hub = InMemoryLiveHub()
