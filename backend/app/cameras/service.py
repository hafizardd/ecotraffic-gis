import asyncio
import logging
import time
from collections.abc import AsyncIterator
from datetime import UTC, datetime

from app.cameras.client import CctvClient, CctvError
from app.cameras.domain import (
    is_live_cam,
    mjpeg_part,
    rewrite_playlist,
    upstream_base,
)
from app.cameras.model import Camera
from app.cameras.repository import CameraRepository
from app.cameras.schema import (
    CameraFeature,
    CameraFeatureCollection,
    CameraProperties,
    GeoJSONPoint,
)
from app.core.config import settings
from app.core.errors import Forbidden, NotFound, Unavailable
from app.live.domain import FreshnessPolicy, classify_freshness
from app.live.repository.reader import LiveRepository
from app.observability import metrics
from app.tracking.domain.rois import resolve, to_normalized

logger = logging.getLogger(__name__)


class CameraService:
    def __init__(
        self, repository: CameraRepository, live: LiveRepository, cctv: CctvClient
    ) -> None:
        self.repository = repository
        self.live = live
        self.cctv = cctv

    async def list_cameras(self) -> CameraFeatureCollection:
        now = datetime.now(UTC)
        return CameraFeatureCollection(
            features=[
                CameraFeature(
                    # [longitude, latitude]
                    geometry=GeoJSONPoint(coordinates=geojson["coordinates"]),
                    properties=_camera_properties(camera, now),
                )
                for camera, geojson in await self.repository.list_live_with_geojson()
            ]
        )

    async def get_camera(self, camera_id: str) -> CameraProperties:
        camera = await self.repository.get(camera_id)
        if camera is None:
            raise NotFound(f"Camera '{camera_id}' not found.")
        return _camera_properties(camera, datetime.now(UTC))

    async def live_playlist(self, camera_id: str) -> str:
        camera = await self._live_source(camera_id)
        try:
            playlist = await self.cctv.fetch_playlist(camera.stream_url, camera.referer)
        except CctvError as exc:
            raise Unavailable(
                f"Upstream stream unavailable for '{camera_id}'."
            ) from exc
        if not playlist:
            metrics.VIDEO_ERRORS.labels("hls", "playlist_status").inc()
            raise Unavailable(f"Upstream stream unavailable for '{camera_id}'.")
        return rewrite_playlist(playlist, camera_id)

    async def live_child_playlist(self, camera_id: str, filename: str) -> str:
        # The master playlist is rewritten, but its child media playlist also
        # contains relative segment names and must be rewritten here.
        url, referer = await self._live_file(camera_id, filename)
        try:
            playlist = await self.cctv.fetch_playlist(url, referer)
        except CctvError as exc:
            if exc.status_code is None:
                raise Unavailable(
                    f"Upstream segment unavailable for '{camera_id}'."
                ) from exc
            error = {403: Forbidden, 404: NotFound}.get(exc.status_code, Unavailable)
            raise error("Upstream segment unavailable.") from exc
        return rewrite_playlist(playlist, camera_id)

    async def live_segment(self, camera_id: str, filename: str) -> AsyncIterator[bytes]:
        """Media segments stream chunk-by-chunk (first bytes flow immediately)
        because the upstream link is slow (~60KB/s for multi-MB segments).
        """
        url, referer = await self._live_file(camera_id, filename)
        return self.cctv.stream_segment(url, referer, camera_id)

    async def tracked_stream(self, camera_id: str) -> AsyncIterator[bytes]:
        """MJPEG parts for one viewer.

        The tracking worker (one per camera, independent of viewers) publishes the
        latest annotated JPEG. This only polls it - it never runs YOLO. Multiple
        clients share the same tracker.
        """
        await self._active_camera(camera_id)
        return self._tracked_frames(camera_id)

    async def snapshot(self, camera_id: str) -> bytes:
        """Latest tracking JPEG, with on-demand ffmpeg fallback when tracker stalls.

        The fallback is cached so concurrent poster loads share one capture.
        """
        try:
            payload, _ = await self.live.get_snapshot(camera_id)
            if payload is None:
                payload = await self.live.get_ondemand_snapshot(camera_id)
        except Exception as exc:
            raise Unavailable("Snapshot store unavailable.") from exc
        if payload is not None:
            return payload

        if not is_live_cam(camera_id, settings.track_cams_list):
            raise NotFound(f"No tracking snapshot for '{camera_id}'.")
        camera = await self._active_camera(camera_id)
        jpeg = await self.cctv.capture_jpeg(camera.stream_url, camera.referer)
        if jpeg is None:
            raise Unavailable(f"Snapshot capture failed for '{camera_id}'.")
        try:
            await self.live.save_ondemand_snapshot(camera_id, jpeg)
        except Exception:
            pass
        return jpeg

    def roi(self, camera_id: str) -> dict:
        if resolve(camera_id) is None:
            raise NotFound(f"No ROI configured for '{camera_id}'.")
        return {"camera_id": camera_id, "roi": to_normalized(camera_id)}

    async def _active_camera(self, camera_id: str) -> Camera:
        camera = await self.repository.get(camera_id)
        if camera is None or not camera.is_active:
            raise NotFound(f"Camera '{camera_id}' not found.")
        return camera

    async def _live_source(self, camera_id: str) -> Camera:
        if not is_live_cam(camera_id, settings.track_cams_list):
            raise Forbidden(f"Live proxy not enabled for '{camera_id}'.")
        return await self._active_camera(camera_id)

    async def _live_file(self, camera_id: str, filename: str) -> tuple[str, str | None]:
        camera = await self._live_source(camera_id)
        return f"{upstream_base(camera.stream_url)}/{filename}", camera.referer

    async def _tracked_frames(self, camera_id: str) -> AsyncIterator[bytes]:
        interval = 1.0 / float(settings.STREAM_FPS)
        started = time.monotonic()
        first = True
        last_warning = float("-inf")
        metrics.STREAMS.labels("mjpeg").inc()
        try:
            last_published: bytes | None = None
            while True:
                try:
                    payload, published_at = await self.live.get_snapshot(camera_id)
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
