"""Shared single-frame HLS capture with Referer + timeouts.

Wowza-backed Jogja CCTV streams reject requests without a Referer and hang
without explicit FFmpeg timeouts. Both the tracking worker and the historical
snapshot worker open captures this way; keep the behavior here only.
"""

import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from app.core.config import settings

_capture_open_lock = threading.Lock()

_CAP_PROP_POS_MSEC = 0  # cv2.CAP_PROP_POS_MSEC


def open_capture(cv2_module, stream_url: str, referer: str | None):
    """Open a capture with Referer + timeouts, or return None on failure."""
    # FFmpeg options are process-global; prevent camera Referer races.
    with _capture_open_lock:
        return _open_capture_locked(cv2_module, stream_url, referer)


def open_live_capture(cv2_module, stream_url: str, referer: str | None):
    """Open a live stream, prefetching HLS segments in parallel when enabled."""
    from app.tracking.client.hls_buffer import HlsPrefetchCapture, is_hls_url

    workers = int(getattr(settings, "HLS_PREFETCH_WORKERS", 1))
    segment_connections = int(getattr(settings, "HLS_SEGMENT_CONNECTIONS", 1))
    start_segments = int(getattr(settings, "HLS_PREFETCH_START_SEGMENTS", 1))
    if workers > 1 and is_hls_url(stream_url):
        capture = HlsPrefetchCapture(
            cv2_module,
            stream_url,
            referer,
            workers=workers,
            segment_connections=segment_connections,
            start_segments=start_segments,
            open_timeout=float(settings.FRAME_CAPTURE_OPEN_TIMEOUT_SECONDS),
            segment_timeout=float(settings.HLS_SEGMENT_TIMEOUT_SECONDS),
        )
        if capture.start():
            return capture
        return None
    return open_capture(cv2_module, stream_url, referer)


def _open_capture_locked(cv2_module, stream_url: str, referer: str | None):
    env_key = "OPENCV_FFMPEG_CAPTURE_OPTIONS"
    previous = os.environ.get(env_key)
    try:
        if not referer:
            os.environ.pop(env_key, None)
        if referer:
            os.environ[env_key] = f"headers;Referer: {referer}\r\n"
        cap = cv2_module.VideoCapture()
        open_ms = int(float(settings.FRAME_CAPTURE_OPEN_TIMEOUT_SECONDS) * 1000)
        read_ms = int(float(settings.FRAME_CAPTURE_READ_TIMEOUT_SECONDS) * 1000)
        # These FFmpeg properties are open-only; cap.set silently ignores them.
        params = [
            cv2_module.CAP_PROP_OPEN_TIMEOUT_MSEC,
            open_ms,
            cv2_module.CAP_PROP_READ_TIMEOUT_MSEC,
            read_ms,
        ]
        backend = cv2_module.CAP_FFMPEG
        if not cap.open(stream_url, backend, params) or not cap.isOpened():
            try:
                cap.release()
            except Exception:
                pass
            return None
        return cap
    finally:
        if previous is None:
            os.environ.pop(env_key, None)
        else:
            os.environ[env_key] = previous


@dataclass(frozen=True, slots=True)
class PlaybackClock:
    """Which stream time (seconds) was due at which wall time, and the last one read.

    ``captured_at`` advances with the stream, so a stalled download delays it but
    leaves no gap in it, while segments that were really skipped do.
    """

    wall: float
    media: float
    last: float
    captured_at: datetime
    filmed_at: datetime | None = None


# Further off schedule than this means the stream stalled or jumped, not slow inference.
_RESYNC_SECONDS = 1.0


def read_live(
    cap,
    clock: PlaybackClock | None,
    interval: float,
    *,
    now: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], object] = time.sleep,
    today: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> tuple[Any | None, PlaybackClock | None]:
    """Return the frame due ``interval`` stream-seconds after the last one.

    HLS delivers whole segments at 25 fps. Reading one frame per tick would replay
    traffic in slow motion, and draining the buffer stalls until the next segment,
    so frames are skipped by their timestamps at real-time speed. When inference is
    slower than ``interval`` more frames are skipped instead of falling behind.
    """
    target = (
        None
        if clock is None
        else max(clock.last + interval, clock.media + now() - clock.wall)
    )
    previous = None if clock is None else clock.last
    while True:
        if not cap.grab():
            return None, None
        position = cap.get(_CAP_PROP_POS_MSEC) / 1000
        # Timestamps that stop or go back mean a restarted stream: resync on it.
        if (
            target is None
            or position >= target - 0.001
            or (previous is not None and position <= previous)
        ):
            break
        previous = position
    ok, frame = cap.retrieve()
    if not ok or frame is None:
        return None, None
    wall, media, captured_at = now(), position, today()
    if clock is not None:
        if position > clock.last:
            advanced = clock.captured_at + timedelta(seconds=position - clock.last)
            captured_at = min(captured_at, advanced)
        early = clock.wall + position - clock.media - wall
        if abs(early) <= interval + _RESYNC_SECONDS:
            wall, media = clock.wall, clock.media
            if early > 0:
                sleep(early)
    filmed_at_fn = getattr(cap, "frame_filmed_at", None)
    filmed_at = filmed_at_fn() if callable(filmed_at_fn) else None
    return frame, PlaybackClock(wall, media, position, captured_at, filmed_at=filmed_at)


def grab_frame(stream_url: str, referer: str | None):
    """Open the stream, grab the newest available BGR frame, release."""
    import cv2

    cap = open_capture(cv2, stream_url, referer)
    if cap is None:
        return None
    try:
        ok = cap.grab()
        if ok:
            ok, frame = cap.retrieve()
        else:
            frame = None
        return frame if ok and frame is not None else None
    finally:
        try:
            cap.release()
        except Exception:
            pass
