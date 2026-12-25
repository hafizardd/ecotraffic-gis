"""Live state the tracker and the segment worker publish (blocking clients).

It goes to Redis, or to the in-memory hub for single-container deployments
without Redis, where the API shares the hub.
"""

from typing import Any

import orjson
import redis

from app.core.config import settings
from app.live.repository.camera_state import camera_key
from app.live.repository.frames import encode_frame, store_frame
from app.live.repository.memory import InMemoryLiveHub
from app.live.repository.segment_state import save_segment_state_json

LivePublisher = redis.Redis | InMemoryLiveHub


def save_snapshot(
    live: LivePublisher,
    camera_id: str,
    frame: Any,
    published_at: float,
    *,
    captured_at: float | None = None,
) -> None:
    if isinstance(live, InMemoryLiveHub):
        payload = encode_frame(
            frame,
            max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
            jpeg_quality=settings.STREAM_JPEG_QUALITY,
        )
        live.set_snapshot(
            camera_id,
            payload,
            published_at,
            captured_at=captured_at,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
        )
        return
    store_frame(
        live,
        f"tracks:snapshot:{camera_id}",
        frame,
        ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
        max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
        jpeg_quality=settings.STREAM_JPEG_QUALITY,
        published_at=published_at,
        captured_at=captured_at,
    )


def _dumps(value: Any) -> str:
    return orjson.dumps(value, default=str).decode()


def publish_camera_state(live: LivePublisher, camera_id: str, state: dict) -> None:
    serialized = _dumps(state)
    if isinstance(live, InMemoryLiveHub):
        live.set_latest_emission(
            camera_id, state, ttl_seconds=settings.LATEST_EMISSION_STATE_TTL_SECONDS
        )
        live.publish(serialized)
        return
    if hasattr(live, "pipeline"):
        pipe = live.pipeline(transaction=False)
        pipe.setex(
            camera_key(camera_id),
            settings.LATEST_EMISSION_STATE_TTL_SECONDS,
            serialized,
        )
        pipe.publish(f"emissions:{camera_id}", serialized)
        pipe.execute()
        return
    live.setex(
        camera_key(camera_id),
        settings.LATEST_EMISSION_STATE_TTL_SECONDS,
        serialized,
    )
    live.publish(f"emissions:{camera_id}", serialized)


def publish_segment_state(live: LivePublisher, segment_id: str, state: dict) -> None:
    if isinstance(live, InMemoryLiveHub):
        saved = {"segment_id": segment_id, **state}
        live.publish(
            _dumps({"type": "segment_update", "segment_id": segment_id, "data": saved})
        )
        return
    raw_saved = save_segment_state_json(
        live,
        segment_id,
        state,
        ttl_seconds=settings.SEGMENT_LATEST_STATE_TTL_SECONDS,
    )
    # Wrap raw JSON directly so we neither duplicate top-level fields nor re-parse.
    live.publish(
        f"emissions:segment:{segment_id}",
        f'{{"type":"segment_update","segment_id":{_dumps(segment_id)},"data":{raw_saved}}}',
    )


def publish_tracks(live: LivePublisher, camera_id: str, payload: dict) -> None:
    # Per-frame tracks are for backend consumers on Redis only; browsers draw
    # boxes from the MJPEG stream, so in-process mode skips them entirely.
    if isinstance(live, InMemoryLiveHub):
        return
    live.publish(f"tracks:{camera_id}", _dumps(payload))
