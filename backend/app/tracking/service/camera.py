import logging
import time
from collections import deque
from datetime import UTC, datetime

import numpy as np

from app.cameras.domain import CameraSource
from app.core.config import settings
from app.emissions.domain.camera_aggregation import (
    EmissionObservation,
    EmissionWindows,
    observe,
)
from app.emissions.domain.fuel_model import calculate_emission
from app.emissions.repository import SyncEmissionRepository
from app.live.domain import camera_state
from app.live.repository.writer import LiveWriter
from app.observability import metrics
from app.tracking.client.detector import VehicleDetector
from app.tracking.domain.flow import (
    FlowState,
    FlowWindow,
    add_exits,
    count_exits,
    occupancy_counts,
)
from app.tracking.domain.rois import to_normalized
from app.tracking.service.flow import FlowService

logger = logging.getLogger(__name__)


class CameraTrackingService:
    """Everything one camera's frames turn into. Holds tracker state, so use one
    instance per camera and thread."""

    def __init__(
        self,
        camera: CameraSource,
        detector: VehicleDetector,
        live: LiveWriter,
        emissions: SyncEmissionRepository,
        flow: FlowService,
    ) -> None:
        self.camera = camera
        self.camera_id = camera.camera_id
        self.detector = detector
        self.live = live
        self.emissions = emissions
        self.flow = flow
        self.emission_windows = EmissionWindows(
            window_seconds=settings.TRACK_DB_FLUSH_SECONDS,
        )
        self.flow_state = self._new_flow_state()
        self.flow_window = FlowWindow(
            settings.SEGMENT_OBSERVATION_WINDOW_SECONDS,
            max_gap_seconds=max(5, 3 / float(settings.TRACK_FPS)),
        )
        self._pending_windows: deque[tuple[dict[str, int], float, datetime]] = deque()
        self._last_flow_frame_at: datetime | None = None
        self._last_emission_publish = float("-inf")

    def process(self, frame: np.ndarray) -> bool:
        """Track, count, store and publish one frame; False when the model gave nothing."""
        try:
            with metrics.INFERENCE.labels(self.camera_id).time():
                result = self.detector.track(
                    frame, tracker=settings.YOLO_TRACKER, iou=settings.YOLO_IOU
                )
        except Exception:
            metrics.TRACK_ERRORS.labels(self.camera_id, "inference").inc()
            logger.exception(
                "tracking_inference_failed", extra={"camera_id": self.camera_id}
            )
            return False
        if result is None:
            return False
        tracks = self.detector.parse_tracks(frame, result)
        occupancy = occupancy_counts(tracks)
        captured_at = datetime.now(UTC)
        flow_exits = self._count_flow(tracks, captured_at)
        instant_emission = calculate_emission(occupancy)
        self._record_emission(occupancy, flow_exits, instant_emission, captured_at)
        annotated = self.detector.annotate(frame, result)
        try:
            self.live.save_snapshot(self.camera_id, annotated, time.time())
            metrics.TRACK_FRAMES.labels(self.camera_id).inc()
            metrics.TRACK_LAST.labels(self.camera_id).set(time.time())
        except Exception:
            metrics.TRACK_ERRORS.labels(self.camera_id, "snapshot").inc()
            logger.warning(
                "tracking_snapshot_store_failed", extra={"camera_id": self.camera_id}
            )
        try:
            self.live.publish_tracks(
                self.camera_id,
                {
                    "type": "track_update",
                    "camera_id": self.camera_id,
                    "timestamp": datetime.now(UTC).isoformat(),
                    "tracks": tracks,
                    "occupancy": occupancy,
                    "flow_exits": flow_exits,
                    "instant_emission": instant_emission,
                    "roi": to_normalized(self.camera_id),
                },
            )
        except Exception:
            metrics.TRACK_ERRORS.labels(self.camera_id, "publish").inc()
            logger.warning(
                "tracking_publish_failed", extra={"camera_id": self.camera_id}
            )
        return True

    def _count_flow(self, tracks: list[dict], captured_at: datetime) -> dict[str, int]:
        if (
            self._last_flow_frame_at is not None
            and (captured_at - self._last_flow_frame_at).total_seconds()
            > self.flow_window.max_gap_seconds
        ):
            # Missing tracks from before a capture outage are not exits.
            self.flow_state = self._new_flow_state()
        self._last_flow_frame_at = captured_at
        self.flow_state, flow_exits = count_exits(self.flow_state, tracks)
        self.flow_window, completed_flow = add_exits(
            self.flow_window, flow_exits, captured_at
        )
        if completed_flow is not None:
            if len(self._pending_windows) >= 10:
                logger.error(
                    "tracking_flow_retry_buffer_full",
                    extra={"camera_id": self.camera_id},
                )
                self._pending_windows.popleft()
            self._pending_windows.append(completed_flow)
            stored = False
            while self._pending_windows:
                counts, duration, observed_at = self._pending_windows[0]
                status = self.flow.store(
                    self.camera_id, str(self.camera.id), counts, observed_at, duration
                )
                if status == "failed":
                    break
                stored = stored or status == "observation_stored"
                self._pending_windows.popleft()
            if stored:
                self.flow.reconcile_in_background()
        return flow_exits

    def _record_emission(
        self,
        occupancy: dict[str, int],
        flow_exits: dict[str, int],
        instant_emission: dict,
        captured_at: datetime,
    ) -> None:
        self.emission_windows, current = observe(
            self.emission_windows,
            EmissionObservation(
                camera_id=self.camera_id,
                camera_database_id=str(self.camera.id),
                job_id=f"track-{self.camera_id}-{captured_at.timestamp()}",
                captured_at=captured_at,
                vehicle_counts=occupancy,
            ),
        )
        latest = camera_state(current.current, datetime.now(UTC))
        latest.update(
            {
                "type": "emission_update",
                "source": "tracking",
                "occupancy": occupancy,
                "flow_exits": flow_exits,
                "instant_emission": instant_emission,
                "calculation_mode": "live_occupancy_estimate",
            }
        )
        now_mono = time.monotonic()
        # Detection runs at TRACK_FPS, but browsers only need ~1 numeric update a
        # second; per-frame publishes re-rendered every client 8x/s for nothing.
        if (
            now_mono - self._last_emission_publish
            >= settings.LIVE_EMISSION_PUBLISH_SECONDS
            or current.completed
        ):
            self._last_emission_publish = now_mono
            try:
                self.live.publish_camera_state(self.camera_id, latest)
            except Exception:
                metrics.TRACK_ERRORS.labels(self.camera_id, "emission_publish").inc()
                logger.exception(
                    "tracking_emission_publish_failed",
                    extra={"camera_id": self.camera_id},
                )
        for completed in current.completed:
            try:
                self.emissions.save_aggregates((completed,))
            except Exception:
                logger.exception(
                    "tracking_historical_emission_store_failed",
                    extra={"camera_id": self.camera_id},
                )

    @staticmethod
    def _new_flow_state() -> FlowState:
        return FlowState(
            min_frames=settings.TRACK_FLOW_MIN_FRAMES,
            exit_frames=settings.TRACK_FLOW_EXIT_FRAMES,
        )
