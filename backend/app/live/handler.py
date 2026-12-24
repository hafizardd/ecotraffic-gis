import asyncio
import hmac
import json
import logging

from fastapi import (
    APIRouter,
    Header,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
    status,
)

from app.core.config import settings
from app.core.database import get_session_factory
from app.live import service
from app.live.dependencies import LiveStoreDep
from app.live.schema import InternalBroadcastPayload

logger = logging.getLogger(__name__)

router = APIRouter()


class ConnectionManager:
    def __init__(self):
        self.active_connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> bool:
        if len(self.active_connections) >= settings.MAX_WS_CONNECTIONS:
            await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER)
            return False

        origin = websocket.headers.get("origin")
        allowed = settings.cors_origins_list
        if (
            origin
            and allowed
            and "*" not in allowed
            and origin.rstrip("/") not in allowed
        ):
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return False

        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info("WebSocket connected. Total: %d", len(self.active_connections))
        return True

    def disconnect(self, websocket: WebSocket) -> None:
        self.active_connections.discard(websocket)
        logger.info("WebSocket disconnected. Total: %d", len(self.active_connections))

    async def _send_safe(self, ws: WebSocket, message: str) -> WebSocket | None:
        try:
            await asyncio.wait_for(ws.send_text(message), timeout=2.0)
            return None
        except Exception:
            return ws

    async def broadcast(self, message: str) -> None:
        if not self.active_connections:
            return
        targets = list(self.active_connections)
        results = await asyncio.gather(
            *(self._send_safe(ws, message) for ws in targets),
            return_exceptions=False,
        )
        for dead in results:
            if dead is not None:
                self.active_connections.discard(dead)


manager = ConnectionManager()


async def send_initial_state(websocket: WebSocket, live: LiveStoreDep) -> None:
    """On new client connect, immediately send the latest known state."""
    try:
        # Not a dependency: that would hold the connection as long as the WebSocket.
        async with get_session_factory()() as db:
            payloads = await service.initial_state(db, live)
        for payload in payloads:
            await asyncio.wait_for(
                websocket.send_text(json.dumps(payload, separators=(",", ":"))),
                timeout=2.0,
            )
    except Exception as e:
        logger.error("send_initial_state failed: %s", e)


@router.websocket("/ws/emissions")
async def websocket_emissions(websocket: WebSocket, live: LiveStoreDep):
    accepted = await manager.connect(websocket)
    if not accepted:
        return

    try:
        await send_initial_state(websocket, live)
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.debug("WebSocket closed with error: %s", e)
    finally:
        manager.disconnect(websocket)


@router.post("/api/internal/broadcast", status_code=202)
async def internal_broadcast(
    payload: InternalBroadcastPayload,
    x_internal_secret: str | None = Header(default=None),
):
    """Lite-Mode push endpoint for scheduled external workers (e.g. GitHub Actions)."""
    if not settings.INTERNAL_API_SECRET:
        raise HTTPException(
            status_code=503, detail="Internal broadcast is not configured."
        )
    if not x_internal_secret or not hmac.compare_digest(
        x_internal_secret, settings.INTERNAL_API_SECRET
    ):
        raise HTTPException(status_code=403, detail="Invalid internal secret.")

    for item in payload.items:
        await manager.broadcast(json.dumps(item, separators=(",", ":")))
    return {
        "broadcasted": len(payload.items),
        "clients": len(manager.active_connections),
    }
