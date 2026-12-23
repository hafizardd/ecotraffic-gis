"""Live state the API reads: camera frames published by the tracker."""

import time
from typing import Protocol, cast

import redis.asyncio as aioredis

from app.observability import metrics
from app.services.live_hub import InMemoryLiveHub

# On-demand snapshot cache (seconds). The tracker already publishes
# tracks:snapshot:{id} at ~10fps; this only covers tracker gaps.
ONDEMAND_SNAPSHOT_TTL_SECONDS = 15


class LiveRepository(Protocol):
    async def get_snapshot(self, camera_id: str) -> tuple[bytes | None, bytes | None]:
        """Latest annotated JPEG and the timestamp it was published at."""
        ...

    async def get_ondemand_snapshot(self, camera_id: str) -> bytes | None: ...

    async def save_ondemand_snapshot(self, camera_id: str, jpeg: bytes) -> None: ...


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
