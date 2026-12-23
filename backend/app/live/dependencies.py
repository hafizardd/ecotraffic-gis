from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends

from app.cameras.repository import CameraRepository
from app.core.database import get_session_factory
from app.core.redis import RedisClient, get_redis, get_sync_redis
from app.emissions.repository import EmissionRepository
from app.live.repository.memory import live_hub
from app.live.repository.reader import (
    InMemoryLiveRepository,
    LiveRepository,
    RedisLiveRepository,
)
from app.live.repository.writer import InMemoryLiveWriter, LiveWriter, RedisLiveWriter
from app.live.service import LiveService
from app.segments.repository import SegmentRepository


async def get_live_repository(redis: RedisClient) -> LiveRepository:
    if redis is None:
        return InMemoryLiveRepository(live_hub)
    return RedisLiveRepository(redis)


LiveRepositoryDep = Annotated[LiveRepository, Depends(get_live_repository)]


@asynccontextmanager
async def open_live_service() -> AsyncGenerator[LiveService]:
    """For the WebSocket, whose request lasts far longer than its one database read."""
    live = await get_live_repository(await get_redis())
    async with get_session_factory()() as db:
        yield LiveService(
            live, CameraRepository(db), SegmentRepository(db), EmissionRepository(db)
        )


def get_live_writer() -> LiveWriter:
    client = get_sync_redis()
    return RedisLiveWriter(client) if client else InMemoryLiveWriter(live_hub)
