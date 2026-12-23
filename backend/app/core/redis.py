from functools import cache
from typing import Annotated

import redis
import redis.asyncio as aioredis
from fastapi import Depends

from app.core.config import settings


@cache
def _shared_client() -> aioredis.Redis | None:
    if not settings.REDIS_URL:
        return None
    return aioredis.from_url(
        settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2
    )


async def get_redis() -> aioredis.Redis | None:
    """The API's one shared client, or None when the deployment has no Redis."""
    return _shared_client()


async def close_redis() -> None:
    client = _shared_client()
    if client is not None:
        await client.aclose()
    _shared_client.cache_clear()


RedisClient = Annotated[aioredis.Redis | None, Depends(get_redis)]


@cache
def get_sync_redis() -> redis.Redis | None:
    """One client per worker process, or None when the deployment has no Redis."""
    if not settings.REDIS_URL:
        return None
    return redis.Redis.from_url(
        settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2
    )
