"""Rules for the monitored CCTV: which cameras are live and how HLS is proxied."""

import re
import uuid
from dataclasses import dataclass
from urllib.parse import urlparse

from app.core.config import settings

CAMERAS = [
    {
        "name": "SIMPANG BALAIKOTA VIEW TIMUR",
        "camera_id": "atcs_balaikota_timur",
        "stream_url": "https://cctvjss.jogjakota.go.id/atcs/ATCS_Simpang_Balaikota_View_Utara.stream/playlist.m3u8",
        "referer": "https://cctv.jogjakota.go.id/",
        "longitude": 110.392313,
        "latitude": -7.799549,
        "is_active": True,
    },
]

# Filenames Wowza HLS may reference. Anything else is rejected (SSRF guard).
_LIVE_EXTENSIONS = ("m3u8", "ts", "m4s", "mp4", "key", "vtt")
_SAFE_FILENAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\.(m3u8|ts|m4s|mp4|key|vtt)$")
_URI_ATTR = re.compile(r'URI="([^"]+)"')


@dataclass(frozen=True, slots=True)
class CameraSource:
    """Processing-safe camera data detached from the ORM session."""

    id: uuid.UUID
    camera_id: str
    stream_url: str
    referer: str | None


def is_live_cam(camera_id: str) -> bool:
    return camera_id in settings.track_cams_list


def upstream_base(stream_url: str) -> str:
    return stream_url.rsplit("/", 1)[0]


def safe_live_filename(name: str) -> str | None:
    base = urlparse(name).path.rsplit("/", 1)[-1]
    if not base or not _SAFE_FILENAME.match(base):
        return None
    ext = base.rsplit(".", 1)[-1].lower()
    if ext not in _LIVE_EXTENSIONS:
        return None
    return base


def rewrite_playlist(text: str, camera_id: str) -> str:
    """Rewrite upstream segment URIs to proxied /live/ URLs (Referer+CORS fix)."""
    prefix = f"/api/cameras/{camera_id}/live/"
    out: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            out.append(line)
            continue
        if stripped.startswith("#"):

            def _replace(m: "re.Match[str]") -> str:
                safe = safe_live_filename(m.group(1))
                if safe is None:
                    return m.group(0)
                return f'URI="{prefix}{safe}"'

            out.append(_URI_ATTR.sub(_replace, line))
            continue
        safe = safe_live_filename(stripped)
        out.append(f"{prefix}{safe}" if safe else line)
    return "\n".join(out) + "\n"


def segment_media_type(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    return {
        "m3u8": "application/vnd.apple.mpegurl",
        "ts": "video/MP2T",
        "m4s": "video/mp4",
        "mp4": "video/mp4",
        "vtt": "text/vtt",
        "key": "application/octet-stream",
    }.get(ext, "application/octet-stream")


def mjpeg_part(payload: bytes, published_at: bytes, now: float) -> bytes:
    return (
        b"--frame\r\n"
        b"Content-Type: image/jpeg\r\n"
        b"Content-Length: " + str(len(payload)).encode() + b"\r\n"
        b"X-Frame-Id: " + published_at + b"\r\n"
        b"X-Frame-Age-Ms: "
        + str(max(0, int((now - float(published_at)) * 1000))).encode()
        + b"\r\n"
        b"\r\n" + payload + b"\r\n"
    )
