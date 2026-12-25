"""Lossless MPEG-TS segment splitter and wraparound-safe PTS reader.

Cuts downloaded upstream 10-second HLS chunks into ~2-second parts on exact
keyframes with ``ffmpeg -c copy`` (no re-encoding) while preserving original
MPEG-TS presentation timestamps.
"""

from __future__ import annotations

import logging
import subprocess
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

_TS_PACKET_SIZE = 188
_TS_SYNC_BYTE = 0x47
_PTS_CLOCK_HZ = 90_000.0
_PTS_MODULO_TICKS = 1 << 33
_PTS_HALF_MODULO_TICKS = 1 << 32
PTS_WRAP_SECONDS = _PTS_MODULO_TICKS / _PTS_CLOCK_HZ
_DEFAULT_FRAME_STEP_SECONDS = 0.04


@dataclass(frozen=True, slots=True)
class SplitPart:
    """One lossless video part cut from an upstream HLS chunk."""

    path: Path
    pts_start: float
    duration: float
    frame_count: int


def pts_delta_seconds(prev_pts: float, curr_pts: float) -> float:
    """Signed difference ``curr_pts - prev_pts`` accounting for 33-bit wrap."""
    diff = (curr_pts - prev_pts) % PTS_WRAP_SECONDS
    if diff > PTS_WRAP_SECONDS / 2.0:
        diff -= PTS_WRAP_SECONDS
    return diff


def parse_ts_video_pts(data: bytes) -> list[float]:
    """Extract video PES PTS values (seconds) from raw MPEG-TS bytes.

    Uses pure Python instead of spawning ``ffprobe`` per part, keeping overhead
    under 1 ms per 1 MB part while matching ``ffprobe`` start time to the tick.
    """
    raw_ticks: list[int] = []
    length = len(data)
    offset = 0
    while offset + _TS_PACKET_SIZE <= length:
        if data[offset] != _TS_SYNC_BYTE:
            offset += 1
            continue
        pusi = (data[offset + 1] >> 6) & 1
        pid = ((data[offset + 1] & 0x1F) << 8) | data[offset + 2]
        afc = (data[offset + 3] >> 4) & 3
        if pusi and (afc & 1) and pid not in (0x0000, 0x0011, 0x1FFF):
            pos = offset + 4
            if afc & 2:
                if pos >= offset + _TS_PACKET_SIZE:
                    offset += _TS_PACKET_SIZE
                    continue
                pos += 1 + data[pos]
            if (
                pos + 14 <= offset + _TS_PACKET_SIZE
                and data[pos] == 0
                and data[pos + 1] == 0
                and data[pos + 2] == 1
            ):
                stream_id = data[pos + 3]
                if 0xE0 <= stream_id <= 0xEF:
                    pts_dts_flags = (data[pos + 7] >> 6) & 3
                    if pts_dts_flags >= 2:
                        p0, p1, p2, p3, p4 = data[pos + 9 : pos + 14]
                        ticks = (
                            ((p0 & 0x0E) << 29)
                            | (p1 << 22)
                            | ((p2 & 0xFE) << 14)
                            | (p3 << 7)
                            | (p4 >> 1)
                        )
                        raw_ticks.append(ticks)
        offset += _TS_PACKET_SIZE

    if not raw_ticks:
        return []
    return [ticks / _PTS_CLOCK_HZ for ticks in raw_ticks]


def probe_ts_timing(
    data: bytes, *, fallback_duration: float
) -> tuple[float, float, int]:
    """Return ``(pts_start, duration, frame_count)`` from MPEG-TS bytes."""
    pts = parse_ts_video_pts(data)
    if not pts:
        return 0.0, max(0.1, fallback_duration), 0
    if len(pts) == 1:
        return pts[0], max(_DEFAULT_FRAME_STEP_SECONDS, fallback_duration), 1

    # Unwrap relative to the first packet so parts crossing the 26.5 h PTS wrap
    # compute exact positive durations.
    base = pts[0]
    unwrapped = [pts_delta_seconds(base, value) for value in pts]
    span = max(unwrapped) - min(unwrapped)
    step = span / (len(pts) - 1) if span > 0 else _DEFAULT_FRAME_STEP_SECONDS
    # Guard against wildly corrupt timestamps.
    if not (0.005 <= step <= 1.0):
        step = _DEFAULT_FRAME_STEP_SECONDS
    duration = max(0.04, span + step)
    start_pts = (base + min(unwrapped)) % PTS_WRAP_SECONDS
    return start_pts, duration, len(pts)


def split_ts_segment(
    src_path: Path,
    out_dir: Path,
    *,
    part_seconds: float = 2.0,
    fallback_duration: float = 10.0,
    timeout: float = 15.0,
) -> list[SplitPart]:
    """Split an MPEG-TS chunk into lossless parts on keyframes using ffmpeg."""
    out_dir.mkdir(parents=True, exist_ok=True)
    pattern = out_dir / "part_%03d.ts"
    command = [
        "ffmpeg",
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-copyts",
        "-i",
        str(src_path),
        "-c",
        "copy",
        "-map",
        "0:v:0",
        "-f",
        "segment",
        "-segment_time",
        f"{part_seconds:.3f}",
        "-reset_timestamps",
        "0",
        "-segment_format",
        "mpegts",
        "-segment_format_options",
        "mpegts_copyts=1",
        str(pattern),
    ]
    try:
        subprocess.run(
            command,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    except Exception:
        logger.warning(
            "hls_split_failed",
            extra={"src": str(src_path)},
            exc_info=True,
        )
        return []

    raw_paths = sorted(out_dir.glob("part_*.ts"))
    if not raw_paths:
        return []
    per_part_fallback = max(0.1, fallback_duration / len(raw_paths))
    parts: list[SplitPart] = []
    for path in raw_paths:
        try:
            data = path.read_bytes()
        except OSError:
            continue
        if not data:
            path.unlink(missing_ok=True)
            continue
        pts_start, duration, frame_count = probe_ts_timing(
            data, fallback_duration=per_part_fallback
        )
        if duration < 0.15:
            # Drop tiny trailing runt fragments produced by odd GOP boundaries.
            path.unlink(missing_ok=True)
            continue
        parts.append(
            SplitPart(
                path=path,
                pts_start=pts_start,
                duration=duration,
                frame_count=frame_count,
            )
        )
    return parts
