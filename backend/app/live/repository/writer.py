"""Live state the tracker and the segment worker publish (blocking clients).

It goes to Redis, or to the in-memory hub for single-container deployments
without Redis, where the API shares the hub.
"""

from typing import Any

import orjson
import redis

from app.core.config import settings
from app.live.domain import HlsPartMeta
from app.live.repository.camera_state import camera_key
from app.live.repository.frames import encode_frame, store_frame
from app.live.repository.memory import InMemoryLiveHub
from app.live.repository.segment_state import save_segment_state_json

LivePublisher = redis.Redis | InMemoryLiveHub


def encode_snapshot_bytes(frame: Any) -> bytes:
    """Encode an annotated BGR frame as JPEG using stream display settings."""
    return encode_frame(
        frame,
        max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
        jpeg_quality=settings.STREAM_JPEG_QUALITY,
    )


def save_snapshot_bytes(
    live: LivePublisher,
    camera_id: str,
    payload: bytes,
    published_at: float,
    *,
    captured_at: float | None = None,
) -> None:
    """Store an already-encoded JPEG snapshot for MJPEG fallback and /snapshot."""
    if isinstance(live, InMemoryLiveHub):
        live.set_snapshot(
            camera_id,
            payload,
            published_at,
            captured_at=captured_at,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
        )
        return
    ttl = max(1, int(settings.TRACK_SNAPSHOT_TTL_SECONDS))
    key = f"tracks:snapshot:{camera_id}"
    pub_key = f"{key}:published_at"
    cap_key = f"{key}:captured_at"
    pub_value = str(published_at).encode()
    cap_value = str(captured_at).encode() if captured_at is not None else None
    if hasattr(live, "pipeline"):
        pipe = live.pipeline(transaction=False)
        pipe.setex(key, ttl, payload)
        pipe.setex(pub_key, ttl, pub_value)
        if cap_value is not None:
            pipe.setex(cap_key, ttl, cap_value)
        pipe.execute()
        return
    live.setex(key, ttl, payload)
    live.setex(pub_key, ttl, pub_value)
    if cap_value is not None:
        live.setex(cap_key, ttl, cap_value)


def publish_hls_part(
    live: LivePublisher,
    camera_id: str,
    meta: HlsPartMeta,
    ts_bytes: bytes,
    boxes_json: bytes,
    *,
    window_seconds: float | None = None,
) -> None:
    """Publish a lossless video part + its box JSON into the sliding HLS window."""
    window = (
        float(settings.LIVE_HLS_WINDOW_SECONDS)
        if window_seconds is None
        else float(window_seconds)
    )
    if isinstance(live, InMemoryLiveHub):
        live.publish_hls_part(
            camera_id,
            meta,
            ts_bytes,
            boxes_json,
            window_seconds=window,
        )
        return

    ttl = max(90, int(window) + 30)
    manifest_key = f"live:hls:{camera_id}:manifest"
    ts_key = f"live:hls:{camera_id}:ts:{meta.part_id}"
    boxes_key = f"live:hls:{camera_id}:boxes:{meta.part_id}"

    raw_manifest = live.get(manifest_key)
    parts: list[HlsPartMeta] = []
    discontinuity_seq = 0
    if isinstance(raw_manifest, (bytes, bytearray, str)):
        try:
            loaded = orjson.loads(raw_manifest)
            parts = [HlsPartMeta.from_dict(item) for item in loaded.get("parts", [])]
            discontinuity_seq = int(loaded.get("discontinuity_sequence", 0))
        except Exception:
            parts = []
            discontinuity_seq = 0

    parts.append(meta)
    total_duration = sum(item.duration for item in parts)
    evicted_ids: list[str] = []
    while len(parts) > 1 and total_duration > window:
        evicted = parts.pop(0)
        total_duration = max(0.0, total_duration - evicted.duration)
        evicted_ids.append(evicted.part_id)
        if parts and parts[0].discontinuity:
            discontinuity_seq += 1

    manifest_bytes = orjson.dumps(
        {
            "discontinuity_sequence": discontinuity_seq,
            "parts": [item.to_dict() for item in parts],
        }
    )
    if hasattr(live, "pipeline"):
        pipe = live.pipeline(transaction=False)
        pipe.setex(ts_key, ttl, ts_bytes)
        pipe.setex(boxes_key, ttl, boxes_json)
        pipe.setex(manifest_key, ttl, manifest_bytes)
        for old_id in evicted_ids:
            pipe.delete(
                f"live:hls:{camera_id}:ts:{old_id}",
                f"live:hls:{camera_id}:boxes:{old_id}",
            )
        pipe.execute()
        return

    live.setex(ts_key, ttl, ts_bytes)
    live.setex(boxes_key, ttl, boxes_json)
    live.setex(manifest_key, ttl, manifest_bytes)
    for old_id in evicted_ids:
        live.delete(
            f"live:hls:{camera_id}:ts:{old_id}",
            f"live:hls:{camera_id}:boxes:{old_id}",
        )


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
