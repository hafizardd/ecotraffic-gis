from typing import Annotated

from fastapi import Depends

from app.bangjo.client import BangJoClient
from app.bangjo.repository import AnswerCache, BangJoRepository
from app.bangjo.service.chat import ChatService
from app.bangjo.service.context import ContextService
from app.core.database import DbSession
from app.core.redis import RedisClient
from app.emissions.dependencies import DisplayFactServiceDep
from app.live.dependencies import LiveRepositoryDep
from app.segments.repository import SegmentRepository


async def get_chat_service(
    db: DbSession,
    redis: RedisClient,
    facts: DisplayFactServiceDep,
    live: LiveRepositoryDep,
) -> ChatService:
    contexts = ContextService(BangJoRepository(db), SegmentRepository(db), facts, live)
    return ChatService(contexts, BangJoClient(), AnswerCache(redis))


ChatServiceDep = Annotated[ChatService, Depends(get_chat_service)]
