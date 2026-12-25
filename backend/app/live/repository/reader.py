"""Live state the API reads: frames and emissions published by the tracker.

It lives in Redis, or in the in-memory hub for single-container deployments
without Redis, where the tracker shares the hub.
"""

import json
import time
from datetime import UTC, datetime
from typing import cast

import redis.asyncio as aioredis

from app.core.config import settings
from app.live.domain import FreshnessPolicy
from app.live.repository.camera_state import load_camera_states
from app.live.repository.memory import InMemoryLiveHub
from app.live.repository.segment_state import segment_key
from app.observability import metrics

# On-demand snapshot cache (seconds). The tracker already publishes
# tracks:snapshot:{id} at ~10fps; this only covers tracker gaps.
ONDEMAND_SNAPSHOT_TTL_SECONDS = 15

LiveStore = aioredis.Redis | InMemoryLiveHub


async def get_snapshot(
    live: LiveStore, camera_id: str
) -> tuple[bytes | None, bytes | None, bytes | None]:
    """Latest annotated JPEG, its publish timestamp, and estimated filming time."""
    if isinstance(live, InMemoryLiveHub):
        return live.get_snapshot(camera_id)
    with metrics.REDIS_TIME.time():
        values = cast(
            "list[bytes | None]",
            await live.mget(
                [
                    f"tracks:snapshot:{camera_id}",
                    f"tracks:snapshot:{camera_id}:published_at",
                    f"tracks:snapshot:{camera_id}:captured_at",
                ]
            ),
        )
    payload = values[0] if len(values) > 0 else None
    published_at = values[1] if len(values) > 1 else None
    captured_at = values[2] if len(values) > 2 else None
    return payload, published_at, captured_at


async def get_ondemand_snapshot(live: LiveStore, camera_id: str) -> bytes | None:
    if isinstance(live, InMemoryLiveHub):
        return live.get_snapshot(f"ondemand:{camera_id}")[0]
    return cast("bytes | None", await live.get(f"snapshot:ondemand:{camera_id}"))


async def save_ondemand_snapshot(live: LiveStore, camera_id: str, jpeg: bytes) -> None:
    if isinstance(live, InMemoryLiveHub):
        live.set_snapshot(
            f"ondemand:{camera_id}",
            jpeg,
            time.time(),
            ttl_seconds=ONDEMAND_SNAPSHOT_TTL_SECONDS,
        )
        return
    await live.setex(
        f"snapshot:ondemand:{camera_id}", ONDEMAND_SNAPSHOT_TTL_SECONDS, jpeg
    )


async def get_camera_states(live: LiveStore, camera_ids: list[str]) -> dict[str, dict]:
    if isinstance(live, InMemoryLiveHub):
        return live.get_many_emissions(camera_ids)
    return await load_camera_states(
        live,
        camera_ids,
        now=datetime.now(UTC),
        freshness_policy=FreshnessPolicy.from_settings(settings),
    )


async def get_segment_states(
    live: LiveStore, segment_ids: list[str]
) -> dict[str, dict]:
    # The hub only pushes segment updates, never keeps them: clients load them over REST.
    if isinstance(live, InMemoryLiveHub) or not segment_ids:
        return {}
    values = await live.mget([segment_key(sid) for sid in segment_ids])
    return {sid: json.loads(value) for sid, value in zip(segment_ids, values) if value}
