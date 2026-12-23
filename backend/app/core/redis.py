from functools import cache
from typing import Annotated

import redis
import redis.asyncio as aioredis
from fastapi import Depends

from app.core.config import settings

_client: aioredis.Redis | None = None


async def get_redis() -> aioredis.Redis | None:
    """The API's one shared client, or None when the deployment has no Redis."""
    global _client
    if _client is None and settings.REDIS_URL:
        _client = aioredis.from_url(
            settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2
        )
    return _client


async def close_redis() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


RedisClient = Annotated[aioredis.Redis | None, Depends(get_redis)]


@cache
def get_sync_redis() -> redis.Redis | None:
    """One client per worker process, or None when the deployment has no Redis."""
    if not settings.REDIS_URL:
        return None
    return redis.Redis.from_url(
        settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2
    )
