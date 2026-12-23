import logging
import threading
import time
from collections.abc import Callable
from datetime import datetime

from app.core.config import settings
from app.emissions.domain.segment_observation import (
    SegmentTrafficObservation,
    VehicleCountSemantics,
)
from app.emissions.repository import SyncEmissionRepository
from app.emissions.service.reconciliation import ReconciliationService
from app.segments.domain import (
    CameraSegmentMapping,
    MappingResolutionError,
    resolve_camera_mapping,
)
from app.segments.repository import SyncSegmentRepository

logger = logging.getLogger(__name__)


class FlowService:
    """Stores counted traffic. One instance is shared by every tracking thread."""

    def __init__(
        self,
        segments: SyncSegmentRepository,
        emissions: SyncEmissionRepository,
        reconciliation: Callable[[], ReconciliationService],
    ) -> None:
        self.segments = segments
        self.emissions = emissions
        self.reconciliation = reconciliation
        self._mappings_cache: tuple[float, list[CameraSegmentMapping]] | None = None
        self._reconcile_running = threading.Event()

    def store(
        self,
        camera_id: str,
        camera_database_id: str,
        counts: dict,
        captured_at: datetime,
        duration: float,
    ) -> str:
        """Persist a completed interval of unique track exits with measured duration.

        Returns a segment_pipeline_status string; never raises (loop must survive).
        """
        try:
            mapping = resolve_camera_mapping(
                self._mappings(),
                camera_id=camera_id,
                captured_at=captured_at,
            )
        except MappingResolutionError:
            logger.warning(
                "tracking_segment_no_mapping", extra={"camera_id": camera_id}
            )
            return "no_mapping"
        except Exception:
            logger.exception(
                "tracking_segment_mapping_failed", extra={"camera_id": camera_id}
            )
            return "failed"
        observation = SegmentTrafficObservation(
            camera_id=camera_id,
            road_segment_id=mapping.road_segment_id,
            lane_or_stream_id=mapping.lane_or_stream_id,
            captured_at=captured_at,
            observation_duration_seconds=duration,
            raw_detected_count=dict(counts),
            vehicle_count_semantics=VehicleCountSemantics.INTERVAL_COUNT,
        )
        try:
            self.emissions.save_observation(observation, camera_database_id)
        except Exception:
            logger.exception(
                "tracking_segment_observation_persistence_failed",
                extra={"camera_id": camera_id},
            )
            return "failed"
        logger.info(
            "tracking_flow_window",
            extra={
                "camera_id": camera_id,
                "segment_id": mapping.road_segment_id,
                "observation_duration_seconds": duration,
                "flow_count": counts,
                "vehicle_count_semantics": "interval_count",
            },
        )
        return "observation_stored"

    def reconcile_in_background(self) -> None:
        """Fill the analytics ledger from stored observations without blocking inference."""
        if not settings.SEGMENT_INLINE_RECONCILE or self._reconcile_running.is_set():
            return
        self._reconcile_running.set()

        def run() -> None:
            try:
                result = self.reconciliation().reconcile()
                if result.get("calculated"):
                    logger.info("tracking_inline_reconcile", extra=result)
            except Exception:
                logger.exception("tracking_inline_reconcile_failed")
            finally:
                self._reconcile_running.clear()

        threading.Thread(target=run, name="segment-reconcile", daemon=True).start()

    def _mappings(self) -> list[CameraSegmentMapping]:
        now = time.monotonic()
        if (
            self._mappings_cache is not None
            and now - self._mappings_cache[0]
            < settings.SEGMENT_MAPPING_CACHE_TTL_SECONDS
        ):
            return self._mappings_cache[1]
        mappings = self.segments.list_active_mappings()
        self._mappings_cache = (now, mappings)
        return mappings
