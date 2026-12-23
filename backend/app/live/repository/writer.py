"""Live state the tracker and the segment worker publish (blocking clients)."""

import json
from typing import Any, Protocol

import redis

from app.core.config import settings
from app.live.repository.camera_state import LatestEmissionStateStore
from app.live.repository.frames import RedisFrameStore
from app.live.repository.memory import InMemoryFrameStore, InMemoryLiveHub
from app.live.repository.segment_state import SegmentLatestStateStore


class LiveWriter(Protocol):
    def save_snapshot(
        self, camera_id: str, frame: Any, published_at: float
    ) -> None: ...

    def publish_camera_state(self, camera_id: str, state: dict) -> None: ...

    def publish_segment_state(self, segment_id: str, state: dict) -> None: ...

    def publish_tracks(self, camera_id: str, payload: dict) -> None: ...


class RedisLiveWriter:
    def __init__(self, client: redis.Redis) -> None:
        self.redis = client
        self.frames = RedisFrameStore(
            client,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
            max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
            jpeg_quality=settings.STREAM_JPEG_QUALITY,
            key_prefix="tracks:snapshot:",
        )
        self.segments = SegmentLatestStateStore(
            client, settings.SEGMENT_LATEST_STATE_TTL_SECONDS
        )

    def save_snapshot(self, camera_id: str, frame: Any, published_at: float) -> None:
        self.frames.store(camera_id, frame, published_at=published_at)

    def publish_camera_state(self, camera_id: str, state: dict) -> None:
        serialized = json.dumps(state, separators=(",", ":"))
        self.redis.setex(
            LatestEmissionStateStore.key_for(camera_id),
            settings.LATEST_EMISSION_STATE_TTL_SECONDS,
            serialized,
        )
        self.redis.publish(f"emissions:{camera_id}", serialized)

    def publish_segment_state(self, segment_id: str, state: dict) -> None:
        saved = self.segments.save(segment_id, state)
        self.redis.publish(
            f"emissions:segment:{segment_id}",
            json.dumps({**saved, "type": "segment_update", "data": saved}),
        )

    def publish_tracks(self, camera_id: str, payload: dict) -> None:
        self.redis.publish(
            f"tracks:{camera_id}", json.dumps(payload, separators=(",", ":"))
        )


class InMemoryLiveWriter:
    """For single-container deployments without Redis; the API shares the hub."""

    def __init__(self, hub: InMemoryLiveHub) -> None:
        self.hub = hub
        self.frames = InMemoryFrameStore(
            hub,
            ttl_seconds=settings.TRACK_SNAPSHOT_TTL_SECONDS,
            max_bytes=settings.INFERENCE_FRAME_MAX_BYTES,
            jpeg_quality=settings.STREAM_JPEG_QUALITY,
        )

    def save_snapshot(self, camera_id: str, frame: Any, published_at: float) -> None:
        self.frames.store(camera_id, frame, published_at=published_at)

    def publish_camera_state(self, camera_id: str, state: dict) -> None:
        serialized = json.dumps(state, separators=(",", ":"))
        self.hub.set_latest_emission(
            camera_id, state, ttl_seconds=settings.LATEST_EMISSION_STATE_TTL_SECONDS
        )
        self.hub.publish(serialized)

    def publish_segment_state(self, segment_id: str, state: dict) -> None:
        saved = {"segment_id": segment_id, **state}
        self.hub.publish(
            json.dumps({**saved, "type": "segment_update", "data": saved}, default=str)
        )

    def publish_tracks(self, camera_id: str, payload: dict) -> None:
        # Per-frame tracks are for backend consumers on Redis only; browsers draw
        # boxes from the MJPEG stream, so in-process mode skips them entirely.
        pass
