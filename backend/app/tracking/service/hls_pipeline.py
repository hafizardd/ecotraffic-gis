"""Lossless HLS chunk -> 2-second parts + box JSON tracking pipeline.

Splits each downloaded upstream 10-second chunk into ~2-second MPEG-TS parts on
keyframes without re-encoding, runs YOLO + ByteTrack at full speed in video time,
and releases tracked parts on a steady part-duration cadence so both hls.js and
Safari native HLS stay smooth without periodic stalls.
"""

from __future__ import annotations

import logging
import shutil
import tempfile
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import orjson

from app.core.config import settings
from app.live.domain import HlsPartMeta, build_hls_boxes_payload
from app.live.repository import writer
from app.live.repository.writer import LivePublisher
from app.observability import metrics
from app.tracking.client.detector import _roi_polygon, annotate, parse_tracks, track
from app.tracking.client.hls_buffer import DownloadedSegment
from app.tracking.client.hls_splitter import (
    SplitPart,
    pts_delta_seconds,
    split_ts_segment,
)
from app.tracking.domain.rois import to_normalized
from app.tracking.domain.timeline import VideoTimeCursor, advance_video_time
from app.tracking.service.camera import (
    Tracker,
    TrackerState,
    record_frame_observations,
)

logger = logging.getLogger(__name__)

_CAP_PROP_POS_MSEC = 0
_CAP_PROP_FPS = 5
_PTS_GAP_THRESHOLD_SECONDS = 0.5
_MAX_QUEUED_PARTS = 12


@dataclass(frozen=True, slots=True)
class FallbackFrame:
    """One pre-encoded annotated JPEG kept for MJPEG fallback and /snapshot."""

    offset_seconds: float
    jpeg_bytes: bytes
    filmed_at: float


@dataclass(frozen=True, slots=True)
class PendingHlsPart:
    """One tracked lossless part waiting to be released into the HLS window."""

    meta: HlsPartMeta
    ts_bytes: bytes
    boxes_json: bytes
    fallback_frames: tuple[FallbackFrame, ...] = ()
    emission_payload: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class HlsPipelineState:
    """Continuous sequence, sampling phase, and PTS tracking across chunks."""

    generation: str
    next_seq: int = 1
    frame_counter: int = 0
    last_pts_end: float | None = None
    video_cursor: VideoTimeCursor = field(default_factory=VideoTimeCursor)
    force_discontinuity: bool = False


def initial_hls_state(generation: str | None = None) -> HlsPipelineState:
    return HlsPipelineState(generation=generation or uuid.uuid4().hex[:8])


def mark_discontinuity(state: HlsPipelineState) -> HlsPipelineState:
    return replace(state, force_discontinuity=True, last_pts_end=None)


class PartPacer:
    """Releases tracked 2-second parts on a steady live cadence.

    Upstream chunks arrive in 10-second bursts (5 x 2 s parts at once). Releasing
    one part every ~2 s prevents Safari native HLS (~6 s buffer) and hls.js from
    running dry between upstream chunks while keeping delay inside 15-20 s.
    """

    def __init__(
        self,
        live: LivePublisher,
        camera_id: str,
        *,
        pace: bool = True,
        max_queued: int = _MAX_QUEUED_PARTS,
    ) -> None:
        self._live = live
        self._camera_id = camera_id
        self._pace = pace
        self._max_queued = max(3, int(max_queued))
        self._cond = threading.Condition()
        self._queue: deque[PendingHlsPart] = deque()
        self._stop = False
        self._thread: threading.Thread | None = None
        self._next_release_mono: float | None = None
        # Age of the newest published video, for the per-chunk log line.
        self.last_publish_age_seconds: float | None = None

    @property
    def queued_seconds(self) -> float:
        """Video waiting to be released, all of it added to the live delay."""
        with self._cond:
            return sum(part.meta.duration for part in self._queue)

    def start(self) -> None:
        if not self._pace:
            return
        with self._cond:
            if self._thread is None or not self._thread.is_alive():
                self._stop = False
                self._thread = threading.Thread(
                    target=self._run,
                    name=f"hls-pacer-{self._camera_id}",
                    daemon=True,
                )
                self._thread.start()

    def enqueue(self, part: PendingHlsPart) -> None:
        if not self._pace:
            self._publish(part, emit_all_fallback=False)
            return
        self.start()
        with self._cond:
            self._queue.append(part)
            dropped = False
            while len(self._queue) > self._max_queued:
                self._queue.popleft()
                dropped = True
            if dropped and self._queue:
                head = self._queue.popleft()
                self._queue.appendleft(
                    replace(head, meta=replace(head.meta, discontinuity=True))
                )
            self._cond.notify()

    def stop(self, timeout: float = 3.0) -> None:
        with self._cond:
            self._stop = True
            self._cond.notify_all()
            thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=timeout)

    def _run(self) -> None:
        while True:
            part, queue_depth = self._take_next()
            if part is None:
                return
            self._publish(part, emit_all_fallback=True, queue_depth=queue_depth)

    def _take_next(self) -> tuple[PendingHlsPart | None, int]:
        with self._cond:
            while not self._stop and not self._queue:
                self._cond.wait(timeout=1.0)
            if self._stop:
                return None, 0
            now = time.monotonic()
            # If the queue sat empty past the scheduled release time, publish
            # immediately; otherwise wait until the next steady 2 s beat.
            if self._next_release_mono is not None:
                wait_for = self._next_release_mono - now
                while wait_for > 0 and not self._stop:
                    self._cond.wait(timeout=min(wait_for, 0.25))
                    now = time.monotonic()
                    wait_for = self._next_release_mono - now
                if self._stop:
                    return None, 0
            part = self._queue.popleft()
            depth = len(self._queue)
            # Gently catch up when more than one upstream 10 s chunk is queued.
            cadence = part.meta.duration * (0.75 if depth > 5 else 1.0)
            base = (
                self._next_release_mono
                if self._next_release_mono is not None
                and now - self._next_release_mono < part.meta.duration
                else now
            )
            self._next_release_mono = base + cadence
            return part, depth

    def _publish(
        self,
        part: PendingHlsPart,
        *,
        emit_all_fallback: bool,
        queue_depth: int = 0,
    ) -> None:
        try:
            writer.publish_hls_part(
                self._live,
                self._camera_id,
                part.meta,
                part.ts_bytes,
                part.boxes_json,
                window_seconds=settings.LIVE_HLS_WINDOW_SECONDS,
            )
            now = time.time()
            metrics.TRACK_LAST.labels(self._camera_id).set(now)
            self.last_publish_age_seconds = (
                now - part.meta.filmed_at - part.meta.duration
            )
        except Exception:
            metrics.TRACK_ERRORS.labels(self._camera_id, "hls_publish").inc()
            logger.warning(
                "tracking_hls_publish_failed",
                extra={"camera_id": self._camera_id, "part_id": part.meta.part_id},
            )

        if part.emission_payload is not None:
            try:
                writer.publish_camera_state(
                    self._live, self._camera_id, part.emission_payload
                )
            except Exception:
                metrics.TRACK_ERRORS.labels(self._camera_id, "emission_publish").inc()
                logger.warning(
                    "tracking_emission_publish_failed",
                    extra={"camera_id": self._camera_id},
                )

        if not part.fallback_frames:
            return
        if not emit_all_fallback:
            last = part.fallback_frames[-1]
            self._save_fallback_frame(last)
            return
        self._emit_fallback_frames(part, queue_depth=queue_depth)

    def _emit_fallback_frames(self, part: PendingHlsPart, *, queue_depth: int) -> None:
        speed = 0.75 if queue_depth > 5 else 1.0
        started = time.monotonic()
        for frame in part.fallback_frames:
            target = started + frame.offset_seconds * speed
            delay = target - time.monotonic()
            if delay > 0:
                with self._cond:
                    if self._stop:
                        return
                    self._cond.wait(timeout=delay)
                    if self._stop:
                        return
            self._save_fallback_frame(frame)

    def _save_fallback_frame(self, frame: FallbackFrame) -> None:
        try:
            writer.save_snapshot_bytes(
                self._live,
                self._camera_id,
                frame.jpeg_bytes,
                time.time(),
                captured_at=frame.filmed_at,
            )
            metrics.TRACK_FRAMES.labels(self._camera_id).inc()
        except Exception:
            metrics.TRACK_ERRORS.labels(self._camera_id, "snapshot").inc()
            logger.warning(
                "tracking_snapshot_store_failed",
                extra={"camera_id": self._camera_id},
            )


def process_hls_segment(
    tracker: Tracker,
    tracker_state: TrackerState,
    hls_state: HlsPipelineState,
    downloaded: DownloadedSegment,
    pacer: PartPacer,
    *,
    cv2_module: Any,
    splitter: Any = split_ts_segment,
) -> tuple[TrackerState, HlsPipelineState, int]:
    """Split, track in video time, and enqueue lossless parts for one 10 s chunk."""
    camera_id = tracker.camera.camera_id
    # Before this chunk is added: what the previous chunks left waiting.
    queued_seconds = pacer.queued_seconds
    chunk_started = time.perf_counter()
    parts_dir = Path(tempfile.mkdtemp(prefix="ecotraffic-parts-"))
    try:
        split_started = time.perf_counter()
        parts: list[SplitPart] = splitter(
            downloaded.path,
            parts_dir,
            part_seconds=float(settings.LIVE_HLS_PART_SECONDS),
            fallback_duration=downloaded.segment.duration,
            timeout=float(settings.FRAME_FFMPEG_TIMEOUT_SECONDS),
        )
        split_ms = (time.perf_counter() - split_started) * 1000.0
    finally:
        try:
            downloaded.path.unlink(missing_ok=True)
        except OSError:
            pass

    if not parts:
        shutil.rmtree(parts_dir, ignore_errors=True)
        return tracker_state, mark_discontinuity(hls_state), 0

    infer_started = time.perf_counter()
    published_parts = 0
    sampled_total = 0
    chunk_offset_s = 0.0
    try:
        for index, part in enumerate(parts):
            discontinuity = _is_discontinuity(
                hls_state,
                part,
                is_first_in_chunk=(index == 0),
                gap_segments=downloaded.gap_segments,
            )
            part_filmed_start = downloaded.filmed_start + chunk_offset_s
            chunk_offset_s += part.duration
            (
                tracker_state,
                hls_state,
                pending,
                sampled_count,
            ) = _track_part(
                tracker,
                tracker_state,
                hls_state,
                part,
                part_filmed_start=part_filmed_start,
                discontinuity=discontinuity,
                cv2_module=cv2_module,
            )
            sampled_total += sampled_count
            if pending is not None:
                pacer.enqueue(pending)
                published_parts += 1
    finally:
        shutil.rmtree(parts_dir, ignore_errors=True)

    infer_ms = (time.perf_counter() - infer_started) * 1000.0
    total_ms = (time.perf_counter() - chunk_started) * 1000.0
    publish_age = pacer.last_publish_age_seconds
    logger.info(
        "tracking_hls_chunk_processed",
        extra={
            "camera_id": camera_id,
            "upstream_seq": downloaded.segment.seq,
            "parts": published_parts,
            "sampled_frames": sampled_total,
            "split_ms": round(split_ms, 1),
            "infer_ms": round(infer_ms, 1),
            "total_ms": round(total_ms, 1),
            "gap_segments": downloaded.gap_segments,
            "fetch_ms": round(downloaded.fetch_seconds * 1000.0, 1),
            "queued_s": round(queued_seconds, 1),
            "publish_age_s": (None if publish_age is None else round(publish_age, 1)),
        },
    )
    return tracker_state, hls_state, published_parts


def _is_discontinuity(
    hls_state: HlsPipelineState,
    part: SplitPart,
    *,
    is_first_in_chunk: bool,
    gap_segments: int,
) -> bool:
    if is_first_in_chunk and (hls_state.force_discontinuity or gap_segments > 0):
        return True
    if hls_state.last_pts_end is None:
        return False
    gap = pts_delta_seconds(hls_state.last_pts_end, part.pts_start)
    return abs(gap) > _PTS_GAP_THRESHOLD_SECONDS


def _track_part(
    tracker: Tracker,
    tracker_state: TrackerState,
    hls_state: HlsPipelineState,
    part: SplitPart,
    *,
    part_filmed_start: float,
    discontinuity: bool,
    cv2_module: Any,
) -> tuple[TrackerState, HlsPipelineState, PendingHlsPart | None, int]:
    camera_id = tracker.camera.camera_id
    try:
        ts_bytes = part.path.read_bytes()
    except OSError:
        return tracker_state, mark_discontinuity(hls_state), None, 0

    cap = cv2_module.VideoCapture(str(part.path))
    if not cap.isOpened():
        try:
            cap.release()
        except Exception:
            pass
        return tracker_state, mark_discontinuity(hls_state), None, 0

    frame_counter = hls_state.frame_counter
    video_cursor = hls_state.video_cursor
    track_fps = float(settings.TRACK_FPS)
    frame_step_seconds = 1.0 / track_fps
    gap_jump_seconds = tracker_state.flow_window.max_gap_seconds + 1.0

    frames_out: list[dict[str, Any]] = []
    fallback_frames: list[FallbackFrame] = []
    latest_emission: dict[str, Any] | None = None
    width = 0
    height = 0
    roi_poly = None
    local_idx = 0
    first_raw_ms: float | None = None
    pending_disc = discontinuity
    sampled_count = 0

    try:
        raw_fps = float(cap.get(_CAP_PROP_FPS) or 0.0)
        source_fps = raw_fps if 1.0 <= raw_fps <= 120.0 else 25.0
        sample_stride = max(1, round(source_fps / track_fps))

        while cap.grab():
            raw_ms = float(cap.get(_CAP_PROP_POS_MSEC) or 0.0)
            if first_raw_ms is None:
                first_raw_ms = raw_ms
                local_s = 0.0
            elif raw_ms > first_raw_ms:
                local_s = (raw_ms - first_raw_ms) / 1000.0
            else:
                local_s = local_idx / source_fps

            should_sample = (frame_counter % sample_stride) == 0
            local_idx += 1
            frame_counter += 1
            if not should_sample:
                continue

            ok, frame = cap.retrieve()
            if not ok or frame is None:
                continue
            if width == 0:
                height, width = frame.shape[:2]
                roi_poly = _roi_polygon(camera_id, frame)

            try:
                with metrics.INFERENCE.labels(camera_id).time():
                    result = track(tracker.detector, frame)
            except Exception:
                metrics.TRACK_ERRORS.labels(camera_id, "inference").inc()
                logger.exception(
                    "tracking_inference_failed", extra={"camera_id": camera_id}
                )
                continue

            tracks = parse_tracks(tracker.detector, frame, result)
            filmed_epoch = part_filmed_start + local_s
            raw_dt = datetime.fromtimestamp(filmed_epoch, tz=UTC)
            video_cursor, video_time = advance_video_time(
                video_cursor,
                raw_dt,
                frame_step_seconds=frame_step_seconds,
                discontinuity=pending_disc,
                min_gap_seconds=gap_jump_seconds,
            )
            pending_disc = False

            (
                tracker_state,
                occupancy,
                flow_exits,
                instant_emission,
                emission_payload,
            ) = record_frame_observations(
                tracker,
                tracker_state,
                tracks,
                video_time,
                publish_live=False,
            )
            if emission_payload is not None:
                latest_emission = emission_payload
            sampled_count += 1

            frames_out.append(
                {
                    "t": round(local_s, 4),
                    "occupancy": occupancy,
                    "boxes": tracks,
                }
            )
            if settings.LIVE_MJPEG_FALLBACK:
                annotated = annotate(
                    tracker.detector,
                    frame,
                    result,
                    roi_poly=roi_poly,
                    use_cached_roi=True,
                    max_width=settings.STREAM_MAX_WIDTH,
                )
                fallback_frames.append(
                    FallbackFrame(
                        offset_seconds=local_s,
                        jpeg_bytes=writer.encode_snapshot_bytes(annotated),
                        filmed_at=filmed_epoch,
                    )
                )
            try:
                writer.publish_tracks(
                    tracker.live,
                    camera_id,
                    {
                        "type": "track_update",
                        "camera_id": camera_id,
                        "timestamp": video_time.isoformat(),
                        "tracks": tracks,
                        "occupancy": occupancy,
                        "flow_exits": flow_exits,
                        "instant_emission": instant_emission,
                        "roi": to_normalized(camera_id),
                    },
                )
            except Exception:
                metrics.TRACK_ERRORS.labels(camera_id, "publish").inc()
    finally:
        try:
            cap.release()
        except Exception:
            pass

    seq = hls_state.next_seq
    part_id = f"{hls_state.generation}_{seq:06d}"
    meta = HlsPartMeta(
        part_id=part_id,
        seq=seq,
        duration=part.duration,
        pts_start=part.pts_start,
        filmed_at=part_filmed_start,
        discontinuity=discontinuity,
    )
    boxes_payload = build_hls_boxes_payload(
        camera_id=camera_id,
        meta=meta,
        width=width or 1920,
        height=height or 1080,
        roi=to_normalized(camera_id),
        frames=frames_out,
    )
    boxes_json = orjson.dumps(boxes_payload)
    next_hls_state = HlsPipelineState(
        generation=hls_state.generation,
        next_seq=seq + 1,
        frame_counter=frame_counter,
        last_pts_end=part.pts_start + part.duration,
        video_cursor=video_cursor,
        force_discontinuity=False,
    )
    return (
        tracker_state,
        next_hls_state,
        PendingHlsPart(
            meta=meta,
            ts_bytes=ts_bytes,
            boxes_json=boxes_json,
            fallback_frames=tuple(fallback_frames),
            emission_payload=latest_emission,
        ),
        sampled_count,
    )
