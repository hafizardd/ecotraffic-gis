"""Live state the API reads: frames and emissions published by the tracker."""

import json
import time
from typing import Protocol, cast

import redis.asyncio as aioredis

from app.core.config import settings
from app.live.domain import FreshnessPolicy
from app.live.repository.camera_state import AsyncLatestEmissionStateStore
from app.live.repository.memory import InMemoryLiveHub
from app.live.repository.segment_state import SegmentLatestStateStore
from app.observability import metrics

# On-demand snapshot cache (seconds). The tracker already publishes
# tracks:snapshot:{id} at ~10fps; this only covers tracker gaps.
ONDEMAND_SNAPSHOT_TTL_SECONDS = 15


class LiveRepository(Protocol):
    async def get_snapshot(self, camera_id: str) -> tuple[bytes | None, bytes | None]:
        """Latest annotated JPEG and the timestamp it was published at."""
        ...

    async def get_ondemand_snapshot(self, camera_id: str) -> bytes | None: ...

    async def save_ondemand_snapshot(self, camera_id: str, jpeg: bytes) -> None: ...

    async def get_camera_states(self, camera_ids: list[str]) -> dict[str, dict]: ...

    async def get_segment_states(self, segment_ids: list[str]) -> dict[str, dict]: ...

    async def delete_segment_states(self, segment_ids: set[str]) -> None: ...


class RedisLiveRepository:
    def __init__(self, redis: aioredis.Redis) -> None:
        self.redis = redis

    async def get_snapshot(self, camera_id: str) -> tuple[bytes | None, bytes | None]:
        with metrics.REDIS_TIME.time():
            payload, published_at = cast(
                "list[bytes | None]",
                await self.redis.mget(
                    [
                        f"tracks:snapshot:{camera_id}",
                        f"tracks:snapshot:{camera_id}:published_at",
                    ]
                ),
            )
        return payload, published_at

    async def get_ondemand_snapshot(self, camera_id: str) -> bytes | None:
        return cast(
            "bytes | None", await self.redis.get(f"snapshot:ondemand:{camera_id}")
        )

    async def save_ondemand_snapshot(self, camera_id: str, jpeg: bytes) -> None:
        await self.redis.setex(
            f"snapshot:ondemand:{camera_id}", ONDEMAND_SNAPSHOT_TTL_SECONDS, jpeg
        )

    async def get_camera_states(self, camera_ids: list[str]) -> dict[str, dict]:
        return await AsyncLatestEmissionStateStore(
            self.redis, freshness_policy=FreshnessPolicy.from_settings(settings)
        ).get_many(camera_ids)

    async def get_segment_states(self, segment_ids: list[str]) -> dict[str, dict]:
        if not segment_ids:
            return {}
        values = await self.redis.mget(
            [SegmentLatestStateStore.key_for(sid) for sid in segment_ids]
        )
        return {
            sid: json.loads(value) for sid, value in zip(segment_ids, values) if value
        }

    async def delete_segment_states(self, segment_ids: set[str]) -> None:
        if segment_ids:
            await self.redis.delete(
                *[SegmentLatestStateStore.key_for(sid) for sid in segment_ids]
            )


class InMemoryLiveRepository:
    """For single-container deployments without Redis; the tracker shares the hub."""

    def __init__(self, hub: InMemoryLiveHub) -> None:
        self.hub = hub

    async def get_snapshot(self, camera_id: str) -> tuple[bytes | None, bytes | None]:
        return self.hub.get_snapshot(camera_id)

    async def get_ondemand_snapshot(self, camera_id: str) -> bytes | None:
        return self.hub.get_snapshot(f"ondemand:{camera_id}")[0]

    async def save_ondemand_snapshot(self, camera_id: str, jpeg: bytes) -> None:
        self.hub.set_snapshot(
            f"ondemand:{camera_id}",
            jpeg,
            time.time(),
            ttl_seconds=ONDEMAND_SNAPSHOT_TTL_SECONDS,
        )

    async def get_camera_states(self, camera_ids: list[str]) -> dict[str, dict]:
        return self.hub.get_many_emissions(camera_ids)

    async def get_segment_states(self, segment_ids: list[str]) -> dict[str, dict]:
        # Segment updates are only pushed, never kept: clients load them over REST.
        return {}

    async def delete_segment_states(self, segment_ids: set[str]) -> None:
        pass
