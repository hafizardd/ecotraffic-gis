from fastapi import APIRouter

from app.bangjo.dependencies import ChatServiceDep
from app.bangjo.schema import ChatRequest

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("/bangjo")
async def bangjo_chat(payload: ChatRequest, service: ChatServiceDep):
    return await service.chat(payload)
