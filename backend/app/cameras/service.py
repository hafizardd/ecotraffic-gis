import asyncio
import logging
import time
from collections.abc import AsyncIterator
from datetime import UTC, datetime

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.cameras import client, repository
from app.cameras.client import CctvError
from app.cameras.domain import (
    is_live_cam,
    mjpeg_part,
    rewrite_playlist,
    upstream_base,
)
from app.cameras.model import Camera
from app.cameras.schema import (
    CameraFeature,
    CameraFeatureCollection,
    CameraProperties,
    GeoJSONPoint,
)
from app.core.config import settings
from app.core.database import get_session_factory
from app.core.errors import Forbidden, NotFound, Unavailable
from app.live.domain import (
    FreshnessPolicy,
    classify_freshness,
    render_hls_playlist,
    safe_hls_part_id,
)
from app.live.repository import reader as live_store
from app.live.repository.reader import LiveStore
from app.observability import metrics
from app.tracking.domain.rois import resolve, to_normalized

logger = logging.getLogger(__name__)

_snapshot_locks: dict[str, asyncio.Lock] = {}


def _snapshot_lock(camera_id: str) -> asyncio.Lock:
    lock = _snapshot_locks.get(camera_id)
    if lock is None:
        lock = asyncio.Lock()
        _snapshot_locks[camera_id] = lock
    return lock


class _FrameBroadcaster:
    """Single poller per camera so N MJPEG viewers share one Redis poll and header."""

    def __init__(self, live: LiveStore, camera_id: str) -> None:
        self._live = live
        self._camera_id = camera_id
        self._event = asyncio.Event()
        self._latest_part: bytes | None = None
        self._latest_published: bytes | None = None
        self._seq = 0
        self._viewers = 0
        self._task: asyncio.Task[None] | None = None

    async def stream(self) -> AsyncIterator[bytes]:
        started = time.monotonic()
        first = True
        seen_seq = -1
        self._viewers += 1
        self._ensure_task()
        metrics.STREAMS.labels("mjpeg").inc()
        try:
            while True:
                if self._seq == seen_seq or self._latest_part is None:
                    event = self._event
                    await event.wait()
                    continue
                seen_seq = self._seq
                part = self._latest_part
                if first:
                    metrics.VIDEO_FIRST.observe(time.monotonic() - started)
                    first = False
                yield part
        finally:
            metrics.STREAMS.labels("mjpeg").dec()
            self._viewers -= 1
            if self._viewers == 0:
                _broadcasters.pop((id(self._live), self._camera_id), None)
                if self._task is not None:
                    task = self._task
                    self._task = None
                    task.cancel()

    def _ensure_task(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._poll())

    async def _poll(self) -> None:
        stream_fps = float(settings.STREAM_FPS)
        track_fps = float(settings.TRACK_FPS)
        # Poll at 2x STREAM_FPS (Nyquist) so frame-publish jitter never skips a
        # 6.25 FPS snapshot; only cap emission rate when STREAM_FPS < TRACK_FPS.
        poll_interval = 0.5 / stream_fps
        min_emit_gap = 0.0 if stream_fps >= track_fps else 1.0 / stream_fps
        last_sent = float("-inf")
        last_warning = float("-inf")
        try:
            while self._viewers > 0:
                try:
                    payload, published_at, captured_at = await live_store.get_snapshot(
                        self._live, self._camera_id
                    )
                except Exception:
                    metrics.VIDEO_ERRORS.labels("mjpeg", "redis").inc()
                    if time.monotonic() - last_warning >= 30:
                        logger.warning(
                            "video_redis_unavailable",
                            extra={"camera_id": self._camera_id},
                            exc_info=True,
                        )
                        last_warning = time.monotonic()
                    await asyncio.sleep(poll_interval)
                    continue
                now_mono = time.monotonic()
                if payload is None:
                    metrics.VIDEO_MISSING.inc()
                elif (
                    published_at is not None
                    and published_at != self._latest_published
                    and (now_mono - last_sent) >= min_emit_gap
                ):
                    self._latest_published = published_at
                    last_sent = now_mono
                    part = mjpeg_part(
                        payload, published_at, time.time(), captured_at=captured_at
                    )
                    metrics.VIDEO_FRAMES.inc()
                    metrics.VIDEO_BYTES.labels("mjpeg").inc(len(payload))
                    self._latest_part = part
                    self._seq += 1
                    previous = self._event
                    self._event = asyncio.Event()
                    previous.set()
                await asyncio.sleep(poll_interval)
        except asyncio.CancelledError:
            pass


_broadcasters: dict[tuple[int, str], _FrameBroadcaster] = {}


def _broadcaster(live: LiveStore, camera_id: str) -> _FrameBroadcaster:
    key = (id(live), camera_id)
    hub = _broadcasters.get(key)
    if hub is None:
        hub = _FrameBroadcaster(live, camera_id)
        _broadcasters[key] = hub
    return hub


async def list_cameras(db: AsyncSession) -> CameraFeatureCollection:
    now = datetime.now(UTC)
    return CameraFeatureCollection(
        features=[
            CameraFeature(
                # [longitude, latitude]
                geometry=GeoJSONPoint(coordinates=geojson["coordinates"]),
                properties=_camera_properties(camera, now),
            )
            for camera, geojson in await repository.list_live_with_geojson(db)
        ]
    )


async def get_camera(db: AsyncSession, camera_id: str) -> CameraProperties:
    camera = await repository.get(db, camera_id)
    if camera is None:
        raise NotFound(f"Camera '{camera_id}' not found.")
    return _camera_properties(camera, datetime.now(UTC))


async def live_playlist(
    db: AsyncSession | None, http: httpx.AsyncClient, camera_id: str
) -> str:
    if db is not None:
        camera = await _live_source(db, camera_id)
        stream_url, referer = camera.stream_url, camera.referer
    else:
        async with get_session_factory()() as session:
            camera = await _live_source(session, camera_id)
            stream_url, referer = camera.stream_url, camera.referer
    try:
        playlist = await client.fetch_playlist(http, stream_url, referer)
    except CctvError as exc:
        raise Unavailable(f"Upstream stream unavailable for '{camera_id}'.") from exc
    if not playlist:
        metrics.VIDEO_ERRORS.labels("hls", "playlist_status").inc()
        raise Unavailable(f"Upstream stream unavailable for '{camera_id}'.")
    return rewrite_playlist(playlist, camera_id)


async def live_child_playlist(
    db: AsyncSession | None, http: httpx.AsyncClient, camera_id: str, filename: str
) -> str:
    # The master playlist is rewritten, but its child media playlist also
    # contains relative segment names and must be rewritten here.
    if db is not None:
        url, referer = await _live_file(db, camera_id, filename)
    else:
        async with get_session_factory()() as session:
            url, referer = await _live_file(session, camera_id, filename)
    try:
        playlist = await client.fetch_playlist(http, url, referer)
    except CctvError as exc:
        if exc.status_code is None:
            raise Unavailable(
                f"Upstream segment unavailable for '{camera_id}'."
            ) from exc
        error = {403: Forbidden, 404: NotFound}.get(exc.status_code, Unavailable)
        raise error("Upstream segment unavailable.") from exc
    return rewrite_playlist(playlist, camera_id)


async def live_segment(
    db: AsyncSession, http: httpx.AsyncClient, camera_id: str, filename: str
) -> AsyncIterator[bytes]:
    """Media segments stream chunk-by-chunk (first bytes flow immediately)
    because the upstream link is slow (~60KB/s for multi-MB segments).
    """
    url, referer = await _live_file(db, camera_id, filename)
    return client.stream_segment(http, url, referer, camera_id)


async def tracked_stream(
    db: AsyncSession, live: LiveStore, camera_id: str
) -> AsyncIterator[bytes]:
    """MJPEG parts for one viewer, sharing one poller per camera."""
    await _active_camera(db, camera_id)
    return _broadcaster(live, camera_id).stream()


async def tracked_hls_playlist(live: LiveStore, camera_id: str) -> str:
    """Published 2-second HLS playlist backed by the tracker's sliding window."""
    if not settings.LIVE_HLS_ENABLED:
        raise Unavailable("Live HLS stream is disabled.")
    if not is_live_cam(camera_id, settings.track_cams_list):
        raise NotFound(f"No live HLS stream for '{camera_id}'.")
    try:
        manifest = await live_store.get_hls_manifest(live, camera_id)
    except Exception as exc:
        raise Unavailable("Live HLS store unavailable.") from exc
    if manifest is None:
        raise Unavailable(f"Live HLS playlist not ready for '{camera_id}'.")
    parts, discontinuity_seq = manifest
    return render_hls_playlist(
        parts,
        discontinuity_sequence=discontinuity_seq,
        target_duration_min=max(1, round(settings.LIVE_HLS_PART_SECONDS)),
    )


async def tracked_hls_part_ts(live: LiveStore, camera_id: str, part_id: str) -> bytes:
    """Lossless MPEG-TS video part from the tracker's sliding window."""
    safe = _validate_hls_part(camera_id, part_id)
    try:
        payload = await live_store.get_hls_part_ts(live, camera_id, safe)
    except Exception as exc:
        raise Unavailable("Live HLS store unavailable.") from exc
    if payload is None:
        raise NotFound("Video part not found.")
    metrics.VIDEO_BYTES.labels("hls_part").inc(len(payload))
    return payload


async def tracked_hls_part_boxes(
    live: LiveStore, camera_id: str, part_id: str
) -> bytes:
    """Tracked box timeline JSON paired with a lossless video part."""
    safe = _validate_hls_part(camera_id, part_id)
    try:
        payload = await live_store.get_hls_part_boxes(live, camera_id, safe)
    except Exception as exc:
        raise Unavailable("Live HLS store unavailable.") from exc
    if payload is None:
        raise NotFound("Track boxes not found.")
    return payload


def _validate_hls_part(camera_id: str, part_id: str) -> str:
    if not settings.LIVE_HLS_ENABLED:
        raise Unavailable("Live HLS stream is disabled.")
    if not is_live_cam(camera_id, settings.track_cams_list):
        raise NotFound(f"No live HLS stream for '{camera_id}'.")
    safe = safe_hls_part_id(part_id)
    if safe is None:
        raise NotFound("Video part not found.")
    return safe


async def snapshot(db: AsyncSession | None, live: LiveStore, camera_id: str) -> bytes:
    """Latest tracking JPEG, with single-flight on-demand ffmpeg fallback."""
    payload = await _cached_snapshot(live, camera_id)
    if payload is not None:
        return payload

    if not is_live_cam(camera_id, settings.track_cams_list):
        raise NotFound(f"No tracking snapshot for '{camera_id}'.")

    if db is not None:
        camera = await _active_camera(db, camera_id)
        stream_url, referer = camera.stream_url, camera.referer
    else:
        async with get_session_factory()() as session:
            camera = await _active_camera(session, camera_id)
            stream_url, referer = camera.stream_url, camera.referer

    async with _snapshot_lock(camera_id):
        payload = await _cached_snapshot(live, camera_id)
        if payload is not None:
            return payload
        jpeg = await client.capture_jpeg(stream_url, referer)
        if jpeg is None:
            raise Unavailable(f"Snapshot capture failed for '{camera_id}'.")
        try:
            await live_store.save_ondemand_snapshot(live, camera_id, jpeg)
        except Exception:
            pass
        return jpeg


async def _cached_snapshot(live: LiveStore, camera_id: str) -> bytes | None:
    try:
        payload, _, _ = await live_store.get_snapshot(live, camera_id)
        if payload is None:
            payload = await live_store.get_ondemand_snapshot(live, camera_id)
        return payload
    except Exception as exc:
        raise Unavailable("Snapshot store unavailable.") from exc


def roi(camera_id: str) -> dict:
    if resolve(camera_id) is None:
        raise NotFound(f"No ROI configured for '{camera_id}'.")
    return {"camera_id": camera_id, "roi": to_normalized(camera_id)}


async def _active_camera(db: AsyncSession, camera_id: str) -> Camera:
    camera = await repository.get(db, camera_id)
    if camera is None or not camera.is_active:
        raise NotFound(f"Camera '{camera_id}' not found.")
    return camera


async def _live_source(db: AsyncSession, camera_id: str) -> Camera:
    if not is_live_cam(camera_id, settings.track_cams_list):
        raise Forbidden(f"Live proxy not enabled for '{camera_id}'.")
    return await _active_camera(db, camera_id)


async def _live_file(
    db: AsyncSession, camera_id: str, filename: str
) -> tuple[str, str | None]:
    camera = await _live_source(db, camera_id)
    return f"{upstream_base(camera.stream_url)}/{filename}", camera.referer


def _camera_properties(camera: Camera, now: datetime) -> CameraProperties:
    freshness = classify_freshness(
        camera.last_success_at,
        now=now,
        policy=FreshnessPolicy.from_settings(settings),
    )
    return CameraProperties(
        id=camera.id,
        name=camera.name,
        camera_id=camera.camera_id,
        stream_url=camera.stream_url,
        is_active=camera.is_active,
        data_source=camera.data_source,
        status=camera.status,
        failure_count=camera.failure_count,
        last_sample_at=camera.last_sample_at,
        last_success_at=camera.last_success_at,
        last_error_at=camera.last_error_at,
        freshness_status=freshness.status.value,
        data_age_seconds=freshness.age_seconds,
        created_at=camera.created_at,
    )
