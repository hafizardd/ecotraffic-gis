"""Continuous ByteTrack worker for ROI verification (single LIVE camera).

Runs outside the snapshot inference path: one thread per camera holds its own
ByteTrack state so IDs survive across frames. Publishes
lightweight track payloads on ``tracks:{camera_id}`` (Redis/analytics) and
stores the latest annotated JPEG (filled ROI + dimmed outside boxes) under
``tracks:snapshot:{camera_id}`` - the single source for the browser MJPEG
display stream at ``GET /api/cameras/{id}/tracked.mjpg``.

Run: ``python -m app.tracking.worker`` (separate process/container).
Snapshot emissions path is untouched.
"""

import logging
import threading
import time

import cv2

from app.cameras.repository import get_active_source
from app.core.config import settings
from app.core.database import get_sync_read_db
from app.observability import metrics
from app.observability.logging import configure_logging
from app.tracking.client.capture import open_live_capture, read_live
from app.tracking.client.hls_buffer import HlsPrefetchCapture
from app.tracking.dependencies import get_tracker
from app.tracking.service.camera import initial_state, process
from app.tracking.service.hls_pipeline import (
    PartPacer,
    initial_hls_state,
    mark_discontinuity,
    process_hls_segment,
)

logger = logging.getLogger(__name__)


def run_camera_loop(camera_id: str, stop: threading.Event) -> None:
    metrics.TRACK_LAST.labels(camera_id).set(0)
    camera = get_active_source(get_sync_read_db, camera_id)
    if camera is None:
        logger.warning("tracking_camera_missing", extra={"camera_id": camera_id})
        return
    tracker = get_tracker(camera)
    state = initial_state()
    hls_state = initial_hls_state()
    pacer = PartPacer(tracker.live, camera_id) if settings.LIVE_HLS_ENABLED else None
    interval = 1.0 / float(settings.TRACK_FPS)

    cap = open_live_capture(cv2, camera.stream_url, camera.referer)
    if cap is None:
        metrics.TRACK_ERRORS.labels(camera_id, "open").inc()
        logger.warning("tracking_open_failed", extra={"camera_id": camera_id})
    clock = None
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
                fresh = get_active_source(get_sync_read_db, camera_id)
                url = fresh.stream_url if fresh else camera.stream_url
                ref = fresh.referer if fresh else camera.referer
                cap = open_live_capture(cv2, url, ref)
                if cap is None:
                    metrics.TRACK_ERRORS.labels(camera_id, "open").inc()
                    consecutive_misses += 1
                    continue
                hls_state = mark_discontinuity(hls_state)
                continue

            if pacer is not None and isinstance(cap, HlsPrefetchCapture):
                downloaded = cap.next_segment()
                if downloaded is None:
                    consecutive_misses += 1
                    metrics.TRACK_ERRORS.labels(camera_id, "capture").inc()
                    logger.warning(
                        "tracking_segment_missed", extra={"camera_id": camera_id}
                    )
                    try:
                        cap.release()
                    except Exception:
                        pass
                    cap = None
                    hls_state = mark_discontinuity(hls_state)
                    continue
                consecutive_misses = 0
                state, hls_state, published = process_hls_segment(
                    tracker,
                    state,
                    hls_state,
                    downloaded,
                    pacer,
                    cv2_module=cv2,
                )
                if published == 0:
                    metrics.TRACK_ERRORS.labels(camera_id, "hls_split").inc()
                continue

            frame, clock = read_live(cap, clock, interval)
            if frame is None or clock is None:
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
            state = process(
                tracker, state, frame, clock.captured_at, filmed_at=clock.filmed_at
            )
    finally:
        if pacer is not None:
            pacer.stop()
        if tracker.db_writer is not None:
            tracker.db_writer.stop()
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
        for cam in settings.track_cams_list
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
