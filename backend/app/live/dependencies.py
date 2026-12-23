from typing import Annotated

from fastapi import Depends

from app.core.redis import RedisClient
from app.live.repository.reader import (
    InMemoryLiveRepository,
    LiveRepository,
    RedisLiveRepository,
)
from app.services.live_hub import live_hub


async def get_live_repository(redis: RedisClient) -> LiveRepository:
    if redis is None:
        return InMemoryLiveRepository(live_hub)
    return RedisLiveRepository(redis)


LiveRepositoryDep = Annotated[LiveRepository, Depends(get_live_repository)]
