from typing import Annotated

from fastapi import Depends

from app.core.redis import RedisClient, get_sync_redis
from app.live.repository.memory import live_hub
from app.live.repository.reader import LiveStore
from app.live.repository.writer import LivePublisher


async def get_live_store(redis: RedisClient) -> LiveStore:
    return live_hub if redis is None else redis


LiveStoreDep = Annotated[LiveStore, Depends(get_live_store)]


def get_live_publisher() -> LivePublisher:
    return get_sync_redis() or live_hub
