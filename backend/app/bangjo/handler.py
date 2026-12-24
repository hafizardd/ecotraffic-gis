from fastapi import APIRouter

from app.bangjo.schema import BangJoReply, ChatRequest
from app.bangjo.service import chat as service
from app.core.redis import RedisClient
from app.live.dependencies import LiveStoreDep

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("/bangjo", response_model=BangJoReply)
async def bangjo_chat(payload: ChatRequest, live: LiveStoreDep, redis: RedisClient):
    return await service.chat(None, live, redis, payload)
