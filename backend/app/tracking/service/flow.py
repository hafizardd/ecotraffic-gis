import logging
import threading
import time
from datetime import datetime

from app.core.cache import dashboard_cache
from app.core.config import settings
from app.core.database import SyncSessions
from app.emissions import repository as emission_repository
from app.emissions.domain.segment_observation import (
    SegmentTrafficObservation,
    VehicleCountSemantics,
)
from app.emissions.service.reconciliation import reconcile
from app.live.repository.writer import LivePublisher
from app.segments import repository as segment_repository
from app.segments.domain import (
    CameraSegmentMapping,
    MappingResolutionError,
    resolve_camera_mapping,
)

logger = logging.getLogger(__name__)


# When the camera mappings were loaded (monotonic), and the mappings.
MappingsCache = tuple[float, list[CameraSegmentMapping]]


def store(
    open_db: SyncSessions,
    cache: MappingsCache | None,
    camera_id: str,
    camera_database_id: str,
    counts: dict,
    captured_at: datetime,
    duration: float,
) -> tuple[MappingsCache | None, str]:
    """Persist a completed interval of unique track exits with measured duration.

    Returns the mappings to reuse and a segment_pipeline_status string; never raises
    (loop must survive).
    """
    try:
        cache = _refresh_mappings(open_db, cache)
        mapping = resolve_camera_mapping(
            cache[1],
            camera_id=camera_id,
            captured_at=captured_at,
        )
    except MappingResolutionError:
        logger.warning("tracking_segment_no_mapping", extra={"camera_id": camera_id})
        return cache, "no_mapping"
    except Exception:
        logger.exception(
            "tracking_segment_mapping_failed", extra={"camera_id": camera_id}
        )
        return cache, "failed"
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
        emission_repository.save_observation(open_db, observation, camera_database_id)
    except Exception:
        logger.exception(
            "tracking_segment_observation_persistence_failed",
            extra={"camera_id": camera_id},
        )
        return cache, "failed"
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
    return cache, "observation_stored"


def reconcile_in_background(open_db: SyncSessions, live: LivePublisher) -> None:
    """Fill the analytics ledger from stored observations without blocking inference."""
    if not settings.SEGMENT_INLINE_RECONCILE:
        return

    def run() -> None:
        try:
            # A run that starts while another is busy returns at once: see its lock.
            result = reconcile(open_db, live)
            if result.get("calculated"):
                dashboard_cache.mark_stale()
                logger.info("tracking_inline_reconcile", extra=result)
        except Exception:
            logger.exception("tracking_inline_reconcile_failed")

    threading.Thread(target=run, name="segment-reconcile", daemon=True).start()


def _refresh_mappings(
    open_db: SyncSessions, cache: MappingsCache | None
) -> MappingsCache:
    now = time.monotonic()
    if cache and now - cache[0] < settings.SEGMENT_MAPPING_CACHE_TTL_SECONDS:
        return cache
    return now, segment_repository.list_active_mappings(open_db)
