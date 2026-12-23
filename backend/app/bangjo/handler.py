from fastapi import APIRouter

from app.bangjo.schema import ChatRequest
from app.bangjo.service import chat as service
from app.core.database import DbSession
from app.core.redis import RedisClient
from app.live.dependencies import LiveStoreDep

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("/bangjo")
async def bangjo_chat(
    payload: ChatRequest, db: DbSession, live: LiveStoreDep, redis: RedisClient
):
    return await service.chat(db, live, redis, payload)
