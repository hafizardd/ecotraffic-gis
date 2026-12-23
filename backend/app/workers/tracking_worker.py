"""Continuous ByteTrack worker for ROI verification (single LIVE camera).

Runs outside the snapshot inference path: one thread per camera holds its own
YOLO tracker state (persist=True) so IDs survive across frames. Publishes
lightweight track payloads on ``tracks:{camera_id}`` (Redis/analytics) and
stores the latest annotated JPEG (filled ROI + dimmed outside boxes) under
``tracks:snapshot:{camera_id}`` - the single source for the browser MJPEG
display stream at ``GET /api/cameras/{id}/tracked.mjpg``.

Run: ``python -m app.workers.tracking_worker`` (separate process/container).
Snapshot emissions path is untouched.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import deque
from datetime import UTC, datetime

import redis

from app.cameras.repository import SyncCameraRepository
from app.core.config import settings
from app.core.database import get_sync_db
from app.models.camera_road_segment import CameraRoadSegment
from app.models.road_segment import RoadSegment
from app.models.segment_traffic_observation import SegmentTrafficObservationRecord
from app.observability import metrics
from app.observability.logging import configure_logging
from app.services.emission_aggregation import (
    EmissionObservation,
    EmissionWindowAggregator,
)
from app.services.historical_emission_store import HistoricalEmissionStore
from app.services.latest_emission_state import LatestEmissionStateStore
from app.services.live_hub import InMemoryFrameStore, live_hub
from app.services.segment_mapping import (
    CameraSegmentMapping,
    MappingResolutionError,
    resolve_camera_mapping,
)
from app.services.segment_observation import (
    SegmentTrafficObservation,
    VehicleCountSemantics,
)
from app.services.segment_observation_store import observation_row
from cv.capture import open_capture as _open_capture
from cv.detector import VehicleDetector
from cv.emission_factors import calculate_emission
from cv.frame_store import RedisFrameStore
from cv.rois import to_normalized
from cv.track_emission import FlowCounter, FlowObservationWindow, occupancy_counts

logger = logging.getLogger(__name__)

TRACK_CHANNEL_PREFIX = "tracks:"

SNAPSHOT_KEY_PREFIX = "tracks:snapshot:"


def _track_cams() -> list[str]:
    return settings.track_cams_list


_segment_mappings_cache: tuple[float, list[CameraSegmentMapping]] | None = None


def _load_segment_mappings_cached() -> list[CameraSegmentMapping]:
    """Sync mapping cache for tracking threads (standalone loader)."""
    global _segment_mappings_cache
    now = time.monotonic()
    if (
        _segment_mappings_cache is not None
        and now - _segment_mappings_cache[0]
        < settings.SEGMENT_MAPPING_CACHE_TTL_SECONDS
    ):
        return _segment_mappings_cache[1]
    from sqlalchemy import select

    from app.cameras.model import Camera

    with get_sync_db() as db:
        rows = db.execute(
            select(
                Camera.camera_id,
                RoadSegment.road_segment_id,
                CameraRoadSegment.lane_or_stream_id,
                CameraRoadSegment.is_active,
                CameraRoadSegment.valid_from,
                CameraRoadSegment.valid_to,
            )
            .join(CameraRoadSegment, CameraRoadSegment.camera_id == Camera.id)
            .join(RoadSegment, CameraRoadSegment.road_segment_id == RoadSegment.id)
            .where(CameraRoadSegment.is_active.is_(True))
        ).all()
    _segment_mappings_cache = (now, [CameraSegmentMapping(*row) for row in rows])
    return _segment_mappings_cache[1]


def _persist_segment_flow(
    camera_id: str,
    camera_database_id: str,
    counts: dict,
    captured_at: datetime,
    duration: float,
) -> str:
    """Persist a completed interval of unique track exits with measured duration.

    Returns a segment_pipeline_status string; never raises (loop must survive).
    """
    from sqlalchemy import select

    try:
        mapping = resolve_camera_mapping(
            _load_segment_mappings_cached(),
            camera_id=camera_id,
            captured_at=captured_at,
        )
    except MappingResolutionError:
        logger.warning("tracking_segment_no_mapping", extra={"camera_id": camera_id})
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
        with get_sync_db() as db:
            segment = db.execute(
                select(RoadSegment).where(
                    RoadSegment.road_segment_id == mapping.road_segment_id
                )
            ).scalar_one()
            db.add(
                SegmentTrafficObservationRecord(
                    **observation_row(
                        observation,
                        road_segment_database_id=segment.id,
                        camera_database_id=camera_database_id,
                    )
                )
            )
            db.flush()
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


_reconcile_running = threading.Event()


def _reconcile_in_background() -> None:
    """Fill the analytics ledger from stored observations without blocking inference."""
    if not settings.SEGMENT_INLINE_RECONCILE or _reconcile_running.is_set():
        return
    _reconcile_running.set()

    def run() -> None:
        try:
            from app.workers.segment_calculation_worker import (
                reconcile_segment_emissions,
            )

            result = reconcile_segment_emissions()
            if result.get("calculated"):
                logger.info("tracking_inline_reconcile", extra=result)
        except Exception:
            logger.exception("tracking_inline_reconcile_failed")
        finally:
            _reconcile_running.clear()

    threading.Thread(target=run, name="segment-reconcile", daemon=True).start()


def _build_tracker(camera_id: str) -> VehicleDetector:
    return VehicleDetector(
        model_path=settings.YOLO_MODEL_PATH,
        confidence_threshold=settings.CONFIDENCE_THRESHOLD,
        device=settings.YOLO_DEVICE,
        image_size=settings.YOLO_IMAGE_SIZE,
        camera_id=camera_id,
    )


def _track_options(detector: VehicleDetector) -> dict:
    options = detector._inference_options()
    options.update(
        {"persist": True, "tracker": settings.YOLO_TRACKER, "iou": settings.YOLO_IOU}
    )
    return options


def _parse_tracks(detector: VehicleDetector, frame, result) -> list[dict]:
    h, w = frame.shape[:2]
    roi_poly = detector._roi_polygon(frame)
    tracks = []
    boxes = getattr(result, "boxes", None)
    if boxes is None:
        return tracks
    for box in boxes:
        try:
            cls_id = int(box.cls[0])
            conf = float(box.conf[0])
        except (TypeError, IndexError, ValueError):
            continue
        if (
            cls_id not in detector.vehicle_classes
            or conf < detector.confidence_threshold
        ):
            continue
        x1, y1, x2, y2 = map(float, box.xyxy[0])
        inside = (
            detector._box_center_inside(roi_poly, int(x1), int(y1), int(x2), int(y2))
            if roi_poly is not None
            else True
        )
        tracks.append(
            {
                "id": VehicleDetector._box_track_id(box),
                "cls": detector.vehicle_classes[cls_id],
                "conf": round(conf, 3),
                "x1": round(x1 / w, 4),
                "y1": round(y1 / h, 4),
                "x2": round(x2 / w, 4),
                "y2": round(y2 / h, 4),
                "inside_roi": inside,
            }
        )
    return tracks


def run_camera_loop(camera_id: str, stop: threading.Event) -> None:
    import cv2

    metrics.TRACK_LAST.labels(camera_id).set(0)
    cameras = SyncCameraRepository()
    camera = cameras.get_active_source(camera_id)
    if camera is None:
        logger.warning("tracking_camera_missing", extra={"camera_id": camera_id})
        return
    detector = _build_tracker(camera_id)
    options = _track_options(detector)
    use_redis = bool(settings.REDIS_URL)
    redis_client = redis.Redis.from_url(settings.REDIS_URL) if use_redis else None
    latest_state_store = LatestEmissionStateStore(
        redis_client,
        ttl_seconds=settings.LATEST_EMISSION_STATE_TTL_SECONDS,
    )
    aggregator = EmissionWindowAggregator(
        window_seconds=settings.TRACK_DB_FLUSH_SECONDS,
    )
    flow = FlowCounter(
        min_frames=settings.TRACK_FLOW_MIN_FRAMES,
        exit_frames=settings.TRACK_FLOW_EXIT_FRAMES,
    )
    historical_store = HistoricalEmissionStore()
    if use_redis and redis_client is not None:
        snapshots = RedisFrameStore(
            redis_client,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
            max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
            jpeg_quality=settings.STREAM_JPEG_QUALITY,
            key_prefix=SNAPSHOT_KEY_PREFIX,
        )
    else:
        snapshots = InMemoryFrameStore(
            live_hub,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
            max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
            jpeg_quality=settings.STREAM_JPEG_QUALITY,
            key_prefix=SNAPSHOT_KEY_PREFIX,
        )
    interval = 1.0 / float(settings.TRACK_FPS)
    next_deadline = time.monotonic()
    flow_window = FlowObservationWindow(
        settings.SEGMENT_OBSERVATION_WINDOW_SECONDS,
        max_gap_seconds=max(5, interval * 3),
    )
    pending_windows = deque()
    last_flow_frame_at = None
    last_emission_publish = float("-inf")

    cap = _open_capture(cv2, camera.stream_url, camera.referer)
    if cap is None:
        metrics.TRACK_ERRORS.labels(camera_id, "open").inc()
        logger.warning("tracking_open_failed", extra={"camera_id": camera_id})
    consecutive_misses = 0
    try:
        while not stop.is_set():
            if cap is None:
                # Reconnect with bounded exponential backoff.
                delay = min(10.0, 2.0 ** min(consecutive_misses, 4))
                logger.info(
                    "tracking_reconnecting",
                    extra={"camera_id": camera_id, "retry_seconds": delay},
                )
                if stop.wait(delay):
                    break
                # Referer can rotate in DB; refresh without restarting the thread.
                fresh = cameras.get_active_source(camera_id)
                url = fresh.stream_url if fresh else camera.stream_url
                ref = fresh.referer if fresh else camera.referer
                cap = _open_capture(cv2, url, ref)
                if cap is None:
                    metrics.TRACK_ERRORS.labels(camera_id, "open").inc()
                    consecutive_misses += 1
                    continue
                continue
            # Read the newest available frame instead of allowing a decoder
            # buffer to turn inference into a delayed replay.
            ok = cap.grab()
            if ok:
                ok, frame = cap.retrieve()
            else:
                frame = None
            if not ok or frame is None:
                consecutive_misses += 1
                metrics.TRACK_ERRORS.labels(camera_id, "capture").inc()
                logger.warning("tracking_frame_missed", extra={"camera_id": camera_id})
                # A failed read may already have consumed the full read timeout.
                # Reopen immediately instead of spending ten timeout cycles here.
                try:
                    cap.release()
                except Exception:
                    pass
                cap = None
                continue
            consecutive_misses = 0
            try:
                # Ultralytics validates tracking-only arguments in model.track;
                # passing persist to model(...) raises on current releases.
                with metrics.INFERENCE.labels(camera_id).time():
                    results = list(detector.model.track(frame, **options))
            except Exception:
                metrics.TRACK_ERRORS.labels(camera_id, "inference").inc()
                logger.exception(
                    "tracking_inference_failed", extra={"camera_id": camera_id}
                )
                time.sleep(interval)
                continue
            if not results:
                time.sleep(interval)
                continue
            result = results[0]
            tracks = _parse_tracks(detector, frame, result)
            occupancy = occupancy_counts(tracks)
            captured_at = datetime.now(UTC)
            if (
                last_flow_frame_at is not None
                and (captured_at - last_flow_frame_at).total_seconds()
                > flow_window.max_gap_seconds
            ):
                # Missing tracks from before a capture outage are not exits.
                flow = FlowCounter(
                    min_frames=settings.TRACK_FLOW_MIN_FRAMES,
                    exit_frames=settings.TRACK_FLOW_EXIT_FRAMES,
                )
            last_flow_frame_at = captured_at
            flow_exits = flow.update(tracks)
            completed_flow = flow_window.add(flow_exits, captured_at)
            if completed_flow is not None:
                if len(pending_windows) >= 10:
                    logger.error(
                        "tracking_flow_retry_buffer_full",
                        extra={"camera_id": camera_id},
                    )
                    pending_windows.popleft()
                pending_windows.append(completed_flow)
                stored = False
                while pending_windows:
                    counts, duration, observed_at = pending_windows[0]
                    status = _persist_segment_flow(
                        camera_id, str(camera.id), counts, observed_at, duration
                    )
                    if status == "failed":
                        break
                    stored = stored or status == "observation_stored"
                    pending_windows.popleft()
                if stored:
                    _reconcile_in_background()
            current = aggregator.add(
                EmissionObservation(
                    camera_id=camera_id,
                    camera_database_id=str(camera.id),
                    job_id=f"track-{camera_id}-{captured_at.timestamp()}",
                    captured_at=captured_at,
                    vehicle_counts=occupancy,
                )
            )
            instant_emission = calculate_emission(occupancy)
            latest = latest_state_store.payload_for(current.current)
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
                now_mono - last_emission_publish
                >= settings.LIVE_EMISSION_PUBLISH_SECONDS
                or current.completed
            ):
                last_emission_publish = now_mono
                try:
                    serialized = json.dumps(latest, separators=(",", ":"))
                    if redis_client is not None:
                        redis_client.setex(
                            latest_state_store.key_for(camera_id),
                            settings.LATEST_EMISSION_STATE_TTL_SECONDS,
                            serialized,
                        )
                        redis_client.publish(f"emissions:{camera_id}", serialized)
                    else:
                        live_hub.set_latest_emission(
                            camera_id,
                            latest,
                            ttl_seconds=settings.LATEST_EMISSION_STATE_TTL_SECONDS,
                        )
                        live_hub.publish(serialized)
                except Exception:
                    metrics.TRACK_ERRORS.labels(camera_id, "emission_publish").inc()
                    logger.exception(
                        "tracking_emission_publish_failed",
                        extra={"camera_id": camera_id},
                    )
            for completed in current.completed:
                try:
                    historical_store.save_many((completed,))
                except Exception:
                    logger.exception(
                        "tracking_historical_emission_store_failed",
                        extra={"camera_id": camera_id},
                    )
            # Annotated snapshot: filled ROI + dimmed outside boxes, IDs on labels.
            _, annotated = detector._parse_result(frame, result, annotate=True)
            try:
                snapshots.store(camera_id, annotated, published_at=time.time())
                metrics.TRACK_FRAMES.labels(camera_id).inc()
                metrics.TRACK_LAST.labels(camera_id).set(time.time())
            except Exception:
                metrics.TRACK_ERRORS.labels(camera_id, "snapshot").inc()
                logger.warning(
                    "tracking_snapshot_store_failed", extra={"camera_id": camera_id}
                )
            # Per-frame tracks are for backend consumers on Redis only; browsers draw
            # boxes from the MJPEG stream, so in-process mode skips them entirely.
            if redis_client is not None:
                payload = {
                    "type": "track_update",
                    "camera_id": camera_id,
                    "timestamp": datetime.now(UTC).isoformat(),
                    "tracks": tracks,
                    "occupancy": occupancy,
                    "flow_exits": flow_exits,
                    "instant_emission": instant_emission,
                    "roi": to_normalized(camera_id),
                }
                try:
                    redis_client.publish(
                        f"{TRACK_CHANNEL_PREFIX}{camera_id}",
                        json.dumps(payload, separators=(",", ":")),
                    )
                except Exception:
                    metrics.TRACK_ERRORS.labels(camera_id, "publish").inc()
                    logger.warning(
                        "tracking_publish_failed", extra={"camera_id": camera_id}
                    )
            next_deadline += interval
            delay = next_deadline - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            else:
                next_deadline = time.monotonic()
    finally:
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass


def main() -> None:
    configure_logging()
    metrics.start_exporter()
    stop = threading.Event()
    threads = [
        threading.Thread(target=run_camera_loop, args=(cam, stop), daemon=True)
        for cam in _track_cams()
    ]
    for t in threads:
        t.start()
    try:
        while any(t.is_alive() for t in threads):
            time.sleep(1.0)
    except KeyboardInterrupt:
        stop.set()


if __name__ == "__main__":
    main()
