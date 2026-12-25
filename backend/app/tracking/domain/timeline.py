"""Monotonic video-time cursor for faster-than-real-time chunk tracking.

Flow windows and emission aggregation must run on video time rather than wall
clock processing time so tracking a 10 s chunk in 2.5 s still accounts for 10 s
of traffic and properly breaks windows across upstream gaps or stream restarts.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta


@dataclass(frozen=True, slots=True)
class VideoTimeCursor:
    """Last video timestamp fed into flow and emission windows."""

    last_time: datetime | None = None


def advance_video_time(
    cursor: VideoTimeCursor,
    raw_filmed_at: datetime,
    *,
    frame_step_seconds: float,
    discontinuity: bool = False,
    min_gap_seconds: float = 0.0,
) -> tuple[VideoTimeCursor, datetime]:
    """Return the next monotonic video timestamp and updated cursor.

    - On normal contiguous frames, keeps ``raw_filmed_at`` when advancing and
      steps forward by ``frame_step_seconds`` if heuristic filming estimates
      slightly jitter backwards at a segment boundary.
    - On a discontinuity (upstream skipped segments or stream restart), forces
      at least ``min_gap_seconds`` forward jump when timestamps would otherwise
      overlap or go backwards so flow windows discard partial intervals and
      finalized emission windows are never revisited.
    """
    if cursor.last_time is None:
        return VideoTimeCursor(last_time=raw_filmed_at), raw_filmed_at

    if discontinuity:
        floor = cursor.last_time + timedelta(
            seconds=max(frame_step_seconds, min_gap_seconds)
        )
        next_time = max(floor, raw_filmed_at)
        return VideoTimeCursor(last_time=next_time), next_time

    if raw_filmed_at > cursor.last_time:
        return VideoTimeCursor(last_time=raw_filmed_at), raw_filmed_at

    next_time = cursor.last_time + timedelta(seconds=frame_step_seconds)
    return VideoTimeCursor(last_time=next_time), next_time
