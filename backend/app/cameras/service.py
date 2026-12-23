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
from app.core.errors import Forbidden, NotFound, Unavailable
from app.live.domain import FreshnessPolicy, classify_freshness
from app.live.repository import reader as live_store
from app.live.repository.reader import LiveStore
from app.observability import metrics
from app.tracking.domain.rois import resolve, to_normalized

logger = logging.getLogger(__name__)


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
    db: AsyncSession, http: httpx.AsyncClient, camera_id: str
) -> str:
    camera = await _live_source(db, camera_id)
    try:
        playlist = await client.fetch_playlist(http, camera.stream_url, camera.referer)
    except CctvError as exc:
        raise Unavailable(f"Upstream stream unavailable for '{camera_id}'.") from exc
    if not playlist:
        metrics.VIDEO_ERRORS.labels("hls", "playlist_status").inc()
        raise Unavailable(f"Upstream stream unavailable for '{camera_id}'.")
    return rewrite_playlist(playlist, camera_id)


async def live_child_playlist(
    db: AsyncSession, http: httpx.AsyncClient, camera_id: str, filename: str
) -> str:
    # The master playlist is rewritten, but its child media playlist also
    # contains relative segment names and must be rewritten here.
    url, referer = await _live_file(db, camera_id, filename)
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
    """MJPEG parts for one viewer.

    The tracking worker (one per camera, independent of viewers) publishes the
    latest annotated JPEG. This only polls it - it never runs YOLO. Multiple
    clients share the same tracker.
    """
    await _active_camera(db, camera_id)
    return _tracked_frames(live, camera_id)


async def snapshot(db: AsyncSession, live: LiveStore, camera_id: str) -> bytes:
    """Latest tracking JPEG, with on-demand ffmpeg fallback when tracker stalls.

    The fallback is cached so concurrent poster loads share one capture.
    """
    try:
        payload, _ = await live_store.get_snapshot(live, camera_id)
        if payload is None:
            payload = await live_store.get_ondemand_snapshot(live, camera_id)
    except Exception as exc:
        raise Unavailable("Snapshot store unavailable.") from exc
    if payload is not None:
        return payload

    if not is_live_cam(camera_id, settings.track_cams_list):
        raise NotFound(f"No tracking snapshot for '{camera_id}'.")
    camera = await _active_camera(db, camera_id)
    jpeg = await client.capture_jpeg(camera.stream_url, camera.referer)
    if jpeg is None:
        raise Unavailable(f"Snapshot capture failed for '{camera_id}'.")
    try:
        await live_store.save_ondemand_snapshot(live, camera_id, jpeg)
    except Exception:
        pass
    return jpeg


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


async def _tracked_frames(live: LiveStore, camera_id: str) -> AsyncIterator[bytes]:
    interval = 1.0 / float(settings.STREAM_FPS)
    started = time.monotonic()
    first = True
    last_warning = float("-inf")
    metrics.STREAMS.labels("mjpeg").inc()
    try:
        last_published: bytes | None = None
        while True:
            try:
                payload, published_at = await live_store.get_snapshot(live, camera_id)
            except Exception:
                metrics.VIDEO_ERRORS.labels("mjpeg", "redis").inc()
                if time.monotonic() - last_warning >= 30:
                    logger.warning(
                        "video_redis_unavailable",
                        extra={"camera_id": camera_id},
                        exc_info=True,
                    )
                    last_warning = time.monotonic()
                await asyncio.sleep(interval)
                continue
            if payload is None:
                metrics.VIDEO_MISSING.inc()
            if (
                payload is not None
                and published_at is not None
                and published_at != last_published
            ):
                last_published = published_at
                if first:
                    metrics.VIDEO_FIRST.observe(time.monotonic() - started)
                    first = False
                metrics.VIDEO_FRAMES.inc()
                metrics.VIDEO_BYTES.labels("mjpeg").inc(len(payload))
                yield mjpeg_part(payload, published_at, time.time())
            await asyncio.sleep(interval)
    finally:
        metrics.STREAMS.labels("mjpeg").dec()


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
