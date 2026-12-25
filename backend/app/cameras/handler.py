from fastapi import APIRouter, Response
from fastapi.responses import StreamingResponse

from app.cameras import service
from app.cameras.dependencies import HttpClient
from app.cameras.domain import safe_live_filename, segment_media_type
from app.cameras.schema import CameraFeatureCollection, CameraProperties
from app.core.database import ReadDbSession
from app.core.errors import NotFound
from app.live.dependencies import LiveStoreDep

router = APIRouter(prefix="/api/cameras", tags=["cameras"])


@router.get("", response_model=CameraFeatureCollection)
async def get_cameras(db: ReadDbSession):
    """The single monitored CCTV camera, served directly."""
    return await service.list_cameras(db)


# Live routes before /{camera_id} so the generic route never shadows them.
@router.get("/{camera_id}/live/playlist.m3u8")
async def get_live_playlist(camera_id: str, http: HttpClient):
    """Proxied HLS playlist with Referer injection (browser can't set Referer)."""
    return Response(
        content=await service.live_playlist(None, http, camera_id),
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/{camera_id}/live/{filename}")
async def get_live_segment(
    camera_id: str, filename: str, db: ReadDbSession, http: HttpClient
):
    """Proxied HLS segment/chunklist with Referer injection."""
    safe = safe_live_filename(filename)
    if safe is None:
        raise NotFound("Segment not found.")
    media_type = segment_media_type(safe)
    if safe.endswith(".m3u8"):
        return Response(
            content=await service.live_child_playlist(None, http, camera_id, safe),
            media_type=media_type,
            headers={"Cache-Control": "no-cache"},
        )
    return StreamingResponse(
        await service.live_segment(db, http, camera_id, safe),
        media_type=media_type,
        headers={"Cache-Control": "max-age=2"},
    )


@router.get("/{camera_id}/hls/playlist.m3u8")
async def get_tracked_hls_playlist(camera_id: str, live: LiveStoreDep):
    """Published 25 FPS lossless HLS playlist synced with per-part box JSON."""
    return Response(
        content=await service.tracked_hls_playlist(live, camera_id),
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "public, max-age=1"},
    )


@router.get("/{camera_id}/hls/parts/{part_id}.ts")
async def get_tracked_hls_part_ts(camera_id: str, part_id: str, live: LiveStoreDep):
    """Published ~2-second lossless MPEG-TS video part."""
    return Response(
        content=await service.tracked_hls_part_ts(live, camera_id, part_id),
        media_type="video/MP2T",
        headers={"Cache-Control": "public, max-age=60, immutable"},
    )


@router.get("/{camera_id}/hls/parts/{part_id}.json")
async def get_tracked_hls_part_boxes(camera_id: str, part_id: str, live: LiveStoreDep):
    """Tracked vehicle boxes and frame occupancy paired with a video part."""
    return Response(
        content=await service.tracked_hls_part_boxes(live, camera_id, part_id),
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=60, immutable"},
    )


@router.get("/{camera_id}/tracked.mjpg")
async def get_tracked_stream(camera_id: str, db: ReadDbSession, live: LiveStoreDep):
    """Annotated MJPEG stream: frames already contain boxes + track IDs."""
    return StreamingResponse(
        await service.tracked_stream(db, live, camera_id),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.get("/{camera_id}", response_model=CameraProperties)
async def get_camera(camera_id: str, db: ReadDbSession):
    """
    Returns a single camera by its slug (camera_id).
    """
    return await service.get_camera(db, camera_id)


@router.get("/{camera_id}/snapshot")
async def get_camera_snapshot(camera_id: str, live: LiveStoreDep):
    """Latest camera JPEG."""
    return Response(
        content=await service.snapshot(None, live, camera_id),
        media_type="image/jpeg",
    )


@router.get("/{camera_id}/tracks")
async def get_camera_tracks(camera_id: str):
    """Normalized ROI polygon for the camera verification overlay."""
    return service.roi(camera_id)
