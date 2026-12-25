import logging
import queue
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any

import numpy as np

from app.cameras.domain import CameraSource
from app.core.config import settings
from app.core.database import SyncSessions
from app.emissions import repository as emission_repository
from app.emissions.domain.camera_aggregation import (
    EmissionObservation,
    EmissionWindows,
    LateEmissionObservation,
    observe,
)
from app.emissions.domain.fuel_model import calculate_emission
from app.live.domain import camera_state
from app.live.repository import writer
from app.live.repository.writer import LivePublisher
from app.observability import metrics
from app.tracking.client.detector import (
    Detector,
    _roi_polygon,
    annotate,
    parse_tracks,
    track,
)
from app.tracking.domain.flow import (
    CompletedFlow,
    FlowState,
    FlowWindow,
    add_exits,
    count_exits,
    occupancy_counts,
)
from app.tracking.domain.rois import to_normalized
from app.tracking.service import flow
from app.tracking.service.flow import MappingsCache

logger = logging.getLogger(__name__)

_MAX_PENDING_WINDOWS = 10


class BackgroundDbWriter:
    """Single daemon thread draining blocking DB writes off the YOLO inference loop.

    Keeps per-writer mapping cache, resolved segment UUIDs, and a bounded retry
    buffer for failed flow windows so transient Postgres errors replay cleanly.
    """

    def __init__(self, maxsize: int = 64) -> None:
        self._queue: queue.Queue[Callable[[], Any] | None] = queue.Queue(
            maxsize=maxsize
        )
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()
        self._mappings: MappingsCache | None = None
        self._segment_ids: dict[str, uuid.UUID] = {}
        self._pending_windows: list[CompletedFlow] = []

    def start(self) -> None:
        with self._lock:
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(
                    target=self._run,
                    name="tracking-db-writer",
                    daemon=True,
                )
                self._thread.start()

    def submit_flow(
        self,
        *,
        open_db: SyncSessions,
        open_read_db: SyncSessions | None,
        live: LivePublisher,
        camera_id: str,
        camera_db_id: str,
        completed_flow: CompletedFlow,
    ) -> None:
        def _persist() -> None:
            if len(self._pending_windows) >= _MAX_PENDING_WINDOWS:
                logger.error(
                    "tracking_flow_retry_buffer_full", extra={"camera_id": camera_id}
                )
            self._pending_windows.append(completed_flow)
            del self._pending_windows[:-_MAX_PENDING_WINDOWS]
            stored = False
            remaining: list[CompletedFlow] = []
            for index, (counts, duration, observed_at) in enumerate(
                self._pending_windows
            ):
                self._mappings, status = flow.store(
                    open_db,
                    self._mappings,
                    camera_id,
                    camera_db_id,
                    counts,
                    observed_at,
                    duration,
                    open_read_db=open_read_db,
                    segment_ids=self._segment_ids,
                )
                if status == "failed":
                    remaining = self._pending_windows[index:]
                    break
                stored = stored or status == "observation_stored"
            self._pending_windows = remaining
            if stored:
                flow.reconcile_in_background(open_db, live, open_read_db=open_read_db)

        self.submit(_persist, camera_id=camera_id)

    def submit(self, task: Callable[[], Any], *, camera_id: str) -> None:
        self.start()
        try:
            self._queue.put_nowait(task)
        except queue.Full:
            metrics.TRACK_ERRORS.labels(camera_id, "db_queue_full").inc()
            logger.warning("tracking_db_writer_full", extra={"camera_id": camera_id})

    def stop(self, timeout: float = 5.0) -> None:
        with self._lock:
            thread = self._thread
        if thread is None or not thread.is_alive():
            return
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            return
        thread.join(timeout=timeout)

    def _run(self) -> None:
        while True:
            task = self._queue.get()
            if task is None:
                return
            try:
                task()
            except Exception:
                logger.exception("tracking_db_writer_task_failed")


@dataclass(frozen=True, slots=True)
class Tracker:
    """What one camera's frames are processed with."""

    camera: CameraSource
    detector: Detector
    live: LivePublisher
    open_db: SyncSessions
    open_read_db: SyncSessions | None = None
    db_writer: BackgroundDbWriter | None = None


@dataclass(frozen=True, slots=True)
class TrackerState:
    """What is remembered from one frame to the next."""

    emission_windows: EmissionWindows
    flow: FlowState
    flow_window: FlowWindow
    pending_windows: tuple[CompletedFlow, ...] = ()
    mappings: MappingsCache | None = None
    last_flow_frame_at: datetime | None = None
    last_emission_publish: float = float("-inf")


def initial_state() -> TrackerState:
    return TrackerState(
        emission_windows=EmissionWindows(
            window_seconds=settings.TRACK_DB_FLUSH_SECONDS
        ),
        flow=_new_flow_state(),
        flow_window=FlowWindow(
            settings.SEGMENT_OBSERVATION_WINDOW_SECONDS,
            max_gap_seconds=max(5, 3 / float(settings.TRACK_FPS)),
        ),
    )


def record_frame_observations(
    tracker: Tracker,
    state: TrackerState,
    tracks: list[dict[str, Any]],
    video_time: datetime,
    *,
    publish_live: bool = True,
) -> tuple[
    TrackerState, dict[str, int], dict[str, int], dict[str, Any], dict[str, Any] | None
]:
    """Update flow and emission windows in video time for one tracked frame.

    Returns ``(state, occupancy, flow_exits, instant_emission, latest_payload)``.
    Shared by both the legacy per-frame loop and the HLS chunk pipeline so both
    paths compute identical vehicle counts and emissions.
    """
    occupancy = occupancy_counts(tracks)
    state, flow_exits = _count_flow(tracker, state, tracks, video_time)
    instant_emission = calculate_emission(occupancy)
    state, latest_payload = _record_emission(
        tracker,
        state,
        occupancy,
        flow_exits,
        instant_emission,
        video_time,
        publish_live=publish_live,
    )
    return state, occupancy, flow_exits, instant_emission, latest_payload


def process(
    tracker: Tracker,
    state: TrackerState,
    frame: np.ndarray,
    streamed_at: datetime,
    *,
    filmed_at: datetime | None = None,
) -> TrackerState:
    """Track, count, store and publish one frame; skip it when inference fails.

    Flow and emissions are measured in video time, so a stalled download or
    faster-than-real-time chunk tracking does not distort windows.
    """
    camera_id = tracker.camera.camera_id
    try:
        with metrics.INFERENCE.labels(camera_id).time():
            result = track(tracker.detector, frame)
    except Exception:
        metrics.TRACK_ERRORS.labels(camera_id, "inference").inc()
        logger.exception("tracking_inference_failed", extra={"camera_id": camera_id})
        return state
    tracks = parse_tracks(tracker.detector, frame, result)
    state, occupancy, flow_exits, instant_emission, _ = record_frame_observations(
        tracker, state, tracks, streamed_at, publish_live=True
    )
    annotated = annotate(
        tracker.detector,
        frame,
        result,
        roi_poly=_roi_polygon(camera_id, frame),
        use_cached_roi=True,
        max_width=settings.STREAM_MAX_WIDTH,
    )
    try:
        writer.save_snapshot(
            tracker.live,
            camera_id,
            annotated,
            time.time(),
            captured_at=filmed_at.timestamp() if filmed_at is not None else None,
        )
        metrics.TRACK_FRAMES.labels(camera_id).inc()
        metrics.TRACK_LAST.labels(camera_id).set(time.time())
    except Exception:
        metrics.TRACK_ERRORS.labels(camera_id, "snapshot").inc()
        logger.warning("tracking_snapshot_store_failed", extra={"camera_id": camera_id})
    try:
        writer.publish_tracks(
            tracker.live,
            camera_id,
            {
                "type": "track_update",
                "camera_id": camera_id,
                "timestamp": datetime.now(UTC).isoformat(),
                "tracks": tracks,
                "occupancy": occupancy,
                "flow_exits": flow_exits,
                "instant_emission": instant_emission,
                "roi": to_normalized(camera_id),
            },
        )
    except Exception:
        metrics.TRACK_ERRORS.labels(camera_id, "publish").inc()
        logger.warning("tracking_publish_failed", extra={"camera_id": camera_id})
    return state


def _count_flow(
    tracker: Tracker, state: TrackerState, tracks: list[dict], captured_at: datetime
) -> tuple[TrackerState, dict[str, int]]:
    interrupted = (
        state.last_flow_frame_at is not None
        and (captured_at - state.last_flow_frame_at).total_seconds()
        > state.flow_window.max_gap_seconds
    )
    # Missing tracks from before a capture outage are not exits.
    flow_state, flow_exits = count_exits(
        _new_flow_state() if interrupted else state.flow, tracks
    )
    flow_window, completed_flow = add_exits(state.flow_window, flow_exits, captured_at)
    state = replace(
        state,
        flow=flow_state,
        flow_window=flow_window,
        last_flow_frame_at=captured_at,
    )
    if completed_flow is None:
        return state, flow_exits
    if tracker.db_writer is not None:
        tracker.db_writer.submit_flow(
            open_db=tracker.open_db,
            open_read_db=tracker.open_read_db,
            live=tracker.live,
            camera_id=tracker.camera.camera_id,
            camera_db_id=str(tracker.camera.id),
            completed_flow=completed_flow,
        )
        return state, flow_exits
    if len(state.pending_windows) >= _MAX_PENDING_WINDOWS:
        logger.error(
            "tracking_flow_retry_buffer_full",
            extra={"camera_id": tracker.camera.camera_id},
        )
    pending = (*state.pending_windows, completed_flow)[-_MAX_PENDING_WINDOWS:]
    state, stored = _store_pending(tracker, replace(state, pending_windows=pending))
    if stored:
        flow.reconcile_in_background(tracker.open_db, tracker.live)
    return state, flow_exits


def _store_pending(tracker: Tracker, state: TrackerState) -> tuple[TrackerState, bool]:
    """Store windows oldest first; the ones from a failure on wait for the next call."""
    mappings, stored = state.mappings, False
    for index, (counts, duration, observed_at) in enumerate(state.pending_windows):
        mappings, status = flow.store(
            tracker.open_db,
            mappings,
            tracker.camera.camera_id,
            str(tracker.camera.id),
            counts,
            observed_at,
            duration,
        )
        if status == "failed":
            waiting = state.pending_windows[index:]
            return replace(state, mappings=mappings, pending_windows=waiting), stored
        stored = stored or status == "observation_stored"
    return replace(state, mappings=mappings, pending_windows=()), stored


def _record_emission(
    tracker: Tracker,
    state: TrackerState,
    occupancy: dict[str, int],
    flow_exits: dict[str, int],
    instant_emission: dict[str, Any],
    captured_at: datetime,
    *,
    publish_live: bool = True,
) -> tuple[TrackerState, dict[str, Any] | None]:
    camera_id = tracker.camera.camera_id
    try:
        emission_windows, current = observe(
            state.emission_windows,
            EmissionObservation(
                camera_id=camera_id,
                camera_database_id=str(tracker.camera.id),
                job_id=f"track-{camera_id}-{captured_at.timestamp()}",
                captured_at=captured_at,
                vehicle_counts=occupancy,
            ),
        )
    except LateEmissionObservation:
        logger.warning(
            "tracking_late_emission_observation_skipped",
            extra={"camera_id": camera_id, "captured_at": captured_at.isoformat()},
        )
        return state, None

    latest = {
        **camera_state(current.current, datetime.now(UTC)),
        "type": "emission_update",
        "source": "tracking",
        "occupancy": occupancy,
        "flow_exits": flow_exits,
        "instant_emission": instant_emission,
        "calculation_mode": "live_occupancy_estimate",
    }
    now_mono = time.monotonic()
    # Detection runs at TRACK_FPS, but browsers only need ~1 numeric update a
    # second; per-frame publishes re-rendered every client 8x/s for nothing.
    publish_due = publish_live and (
        now_mono - state.last_emission_publish >= settings.LIVE_EMISSION_PUBLISH_SECONDS
        or bool(current.completed)
    )
    if publish_due:
        try:
            writer.publish_camera_state(tracker.live, camera_id, latest)
        except Exception:
            metrics.TRACK_ERRORS.labels(camera_id, "emission_publish").inc()
            logger.exception(
                "tracking_emission_publish_failed",
                extra={"camera_id": camera_id},
            )
    if current.completed:
        completed_batch = tuple(current.completed)
        if tracker.db_writer is not None:
            open_db = tracker.open_db
            tracker.db_writer.submit(
                lambda: emission_repository.save_aggregates(open_db, completed_batch),
                camera_id=camera_id,
            )
        else:
            for completed in completed_batch:
                try:
                    emission_repository.save_aggregates(tracker.open_db, (completed,))
                except Exception:
                    logger.exception(
                        "tracking_historical_emission_store_failed",
                        extra={"camera_id": camera_id},
                    )
    return (
        replace(
            state,
            emission_windows=emission_windows,
            last_emission_publish=(
                now_mono if publish_due else state.last_emission_publish
            ),
        ),
        latest,
    )


def _new_flow_state() -> FlowState:
    return FlowState(
        min_frames=settings.TRACK_FLOW_MIN_FRAMES,
        exit_frames=settings.TRACK_FLOW_EXIT_FRAMES,
        min_travel=settings.TRACK_FLOW_MIN_TRAVEL,
    )
