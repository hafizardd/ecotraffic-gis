"""The upstream CCTV server, which rejects requests without its Referer."""

import asyncio
import logging
from collections.abc import AsyncIterator
from functools import cache

import httpx

from app.core.config import settings
from app.observability import metrics

logger = logging.getLogger(__name__)


@cache
def get_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        # Playlists are tiny (fast); segments are multi-MB over a slow
        # upstream link, so reads get a generous per-read timeout and
        # segments stream chunk-by-chunk instead of buffering.
        timeout=httpx.Timeout(60.0, connect=5.0),
        follow_redirects=True,
        headers={"User-Agent": "EcoTrafficGIS/1.0"},
    )


async def close_http_client() -> None:
    if get_http_client.cache_info().currsize:
        await get_http_client().aclose()
    get_http_client.cache_clear()


class CctvError(RuntimeError):
    """The upstream did not deliver; ``status_code`` is None when it never answered."""

    def __init__(self, status_code: int | None = None) -> None:
        self.status_code = status_code
        super().__init__(status_code)


async def fetch_playlist(http: httpx.AsyncClient, url: str, referer: str | None) -> str:
    try:
        with metrics.VIDEO_UPSTREAM.time():
            resp = await http.get(url, headers=_headers(referer))
    except httpx.HTTPError as exc:
        metrics.VIDEO_ERRORS.labels("hls", "playlist_error").inc()
        raise CctvError from exc
    if resp.status_code != 200:
        metrics.VIDEO_ERRORS.labels("hls", "playlist_status").inc()
        raise CctvError(resp.status_code)
    return resp.text


async def stream_segment(
    http: httpx.AsyncClient, url: str, referer: str | None, camera_id: str
) -> AsyncIterator[bytes]:
    metrics.STREAMS.labels("hls").inc()
    try:
        async with http.stream("GET", url, headers=_headers(referer)) as resp:
            if resp.status_code != 200:
                metrics.VIDEO_ERRORS.labels("hls", "upstream_status").inc()
                logger.warning(
                    "video_upstream_status",
                    extra={"camera_id": camera_id, "status": resp.status_code},
                )
                return
            async for chunk in resp.aiter_bytes(64 * 1024):
                metrics.VIDEO_BYTES.labels("hls").inc(len(chunk))
                yield chunk
    except httpx.HTTPError:
        metrics.VIDEO_ERRORS.labels("hls", "upstream_error").inc()
        logger.warning("video_upstream_error", extra={"camera_id": camera_id})
        return
    finally:
        metrics.STREAMS.labels("hls").dec()


async def capture_jpeg(stream_url: str, referer: str | None) -> bytes | None:
    """Single ffmpeg frame as mjpeg bytes (keeps API image free of OpenCV)."""
    timeout = int(settings.FRAME_FFMPEG_TIMEOUT_SECONDS)
    command = [
        "ffmpeg",
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-rw_timeout",
        str(timeout * 1_000_000),
    ]
    if referer:
        command.extend(["-headers", f"Referer: {referer}\r\n"])
    command.extend(
        [
            "-i",
            stream_url,
            "-frames:v",
            "1",
            "-f",
            "image2",
            "-vcodec",
            "mjpeg",
            "-q:v",
            "3",
            "-",
        ]
    )
    proc: asyncio.subprocess.Process | None = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.CancelledError:
        if proc is not None and proc.returncode is None:
            proc.kill()
            await proc.wait()
        raise
    except TimeoutError:
        if proc is not None and proc.returncode is None:
            proc.kill()
            await proc.wait()
        return None
    except Exception:
        return None
    if proc.returncode != 0 or not stdout:
        return None
    if len(stdout) > int(settings.INFERENCE_FRAME_MAX_BYTES):
        return None
    return stdout


def _headers(referer: str | None) -> dict[str, str]:
    return {"Referer": referer} if referer else {}
