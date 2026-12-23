import asyncio
from datetime import datetime, timezone
import hmac
import json
import logging

import redis.asyncio as aioredis
from fastapi import (
    APIRouter,
    Header,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from pydantic import BaseModel
from sqlalchemy import select

from app.core.config import settings
from app.core.database import get_session_factory
from app.models.camera import Camera
from app.models.emission import Emission
from app.models.road_segment import RoadSegment
from app.services.data_freshness import FreshnessPolicy, add_freshness
from app.services.latest_emission_state import AsyncLatestEmissionStateStore
from app.services.live_hub import live_hub
from app.services.segment_latest_state import SegmentLatestStateStore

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


async def send_initial_state(websocket: WebSocket) -> None:
    """
    On new client connect, immediately send cached latest state for the monitored
    camera (and its road segments via a single Redis MGET). In Lite Mode (no
    Redis), falls back cleanly to a single Postgres DISTINCT ON query.
    """
    try:
        factory = get_session_factory()
        async with factory() as db:
            cam_query = (
                select(Camera)
                .where(Camera.is_active == True)  # noqa: E712
                .where(Camera.camera_id.in_(settings.track_cams_list))
            )
            cam_result = await db.execute(cam_query)
            cameras = cam_result.scalars().all()
            camera_ids = [camera.camera_id for camera in cameras]

            cached: dict = {}
            segment_payloads: list[dict] = []

            if not settings.is_lite_mode and settings.REDIS_URL:
                client = None
                try:
                    client = aioredis.from_url(
                        settings.REDIS_URL, decode_responses=True
                    )
                    cached = await AsyncLatestEmissionStateStore(
                        client,
                        freshness_policy=FreshnessPolicy.from_settings(settings),
                    ).get_many(camera_ids)

                    segment_result = await db.execute(
                        select(RoadSegment.road_segment_id).where(
                            RoadSegment.road_segment_id.is_not(None)
                        )
                    )
                    segment_ids = list(segment_result.scalars().all())
                    if segment_ids:
                        segment_store = SegmentLatestStateStore(client)
                        keys = [segment_store.key_for(sid) for sid in segment_ids]
                        raw_states = await client.mget(keys)
                        for sid, raw in zip(segment_ids, raw_states):
                            if raw:
                                parsed = json.loads(raw)
                                segment_payloads.append(
                                    {
                                        **parsed,
                                        "type": "segment_update",
                                        "segment_id": sid,
                                        "data": parsed,
                                    }
                                )
                except Exception:
                    logger.warning("redis_initial_state_unavailable", exc_info=True)
                finally:
                    if client is not None:
                        await client.aclose()
            else:
                cached = live_hub.get_many_emissions(camera_ids)

            missing = [camera for camera in cameras if camera.camera_id not in cached]
            fallback_by_database_id = {}
            if missing:
                fallback_result = await db.execute(
                    select(Emission)
                    .where(Emission.camera_id.in_([camera.id for camera in missing]))
                    .order_by(Emission.camera_id, Emission.timestamp.desc())
                    .distinct(Emission.camera_id)
                )
                fallback_by_database_id = {
                    emission.camera_id: emission
                    for emission in fallback_result.scalars().all()
                }

            for camera in cameras:
                payload = cached.get(camera.camera_id)
                if payload is None:
                    emission = fallback_by_database_id.get(camera.id)
                    if emission is None:
                        continue
                    payload = _legacy_emission_payload(camera.camera_id, emission)
                await asyncio.wait_for(
                    websocket.send_text(json.dumps(payload)), timeout=2.0
                )

            for seg_payload in segment_payloads:
                await asyncio.wait_for(
                    websocket.send_text(json.dumps(seg_payload)), timeout=2.0
                )

    except Exception as e:
        logger.error("send_initial_state failed: %s", e)


def _legacy_emission_payload(camera_id: str, emission: Emission) -> dict:
    payload = {
        "type": "emission_update",
        "camera_id": camera_id,
        "timestamp": emission.timestamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "car": emission.car,
        "motorcycle": emission.motorcycle,
        "bus": emission.bus,
        "truck": emission.truck,
        "total_tsp_g_per_min": emission.total_tsp_g_per_min,
        "total_tsp_kg_per_hr": emission.total_tsp_kg_per_hr,
        "total_nox_g_per_min": emission.total_nox_g_per_min,
        "total_nox_kg_per_hr": emission.total_nox_kg_per_hr,
        "total_so2_g_per_min": emission.total_so2_g_per_min,
        "total_so2_kg_per_hr": emission.total_so2_kg_per_hr,
        "total_hc_g_per_min": emission.total_hc_g_per_min,
        "total_hc_kg_per_hr": emission.total_hc_kg_per_hr,
        "total_co_g_per_min": emission.total_co_g_per_min,
        "total_co_kg_per_hr": emission.total_co_kg_per_hr,
        "total_co2_g_per_min": emission.total_co2_g_per_min,
        "total_co2_kg_per_hr": emission.total_co2_kg_per_hr,
        "total_ch4_g_per_min": emission.total_ch4_g_per_min,
        "total_ch4_kg_per_hr": emission.total_ch4_kg_per_hr,
        "total_n2o_g_per_min": emission.total_n2o_g_per_min,
        "total_n2o_kg_per_hr": emission.total_n2o_kg_per_hr,
        "cycle_duration_s": emission.cycle_duration_s,
    }
    return add_freshness(
        payload,
        observed_at=emission.timestamp,
        now=datetime.now(timezone.utc),
        policy=FreshnessPolicy.from_settings(settings),
    )


@router.websocket("/ws/emissions")
async def websocket_emissions(websocket: WebSocket):
    accepted = await manager.connect(websocket)
    if not accepted:
        return

    try:
        await send_initial_state(websocket)
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.debug("WebSocket closed with error: %s", e)
    finally:
        manager.disconnect(websocket)


class InternalBroadcastPayload(BaseModel):
    items: list[dict]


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
        await manager.broadcast(json.dumps(item))
    return {
        "broadcasted": len(payload.items),
        "clients": len(manager.active_connections),
    }


async def redis_subscriber():
    logger.info("Redis subscriber starting...")

    while True:
        client = None
        try:
            client = aioredis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
            )
            pubsub = client.pubsub()
            # Per-frame track payloads stay on Redis for backend consumers; the
            # browser draws boxes from the MJPEG stream, so they are not fanned out.
            await pubsub.psubscribe("emissions:*")
            logger.info("Subscribed to patterns: emissions:*")

            async for message in pubsub.listen():
                if message["type"] == "pmessage":
                    data = message["data"]
                    await manager.broadcast(data)
        except asyncio.CancelledError:
            logger.info("Redis subscriber shutting down.")
            raise
        except Exception as e:
            logger.error("Redis subscriber error: %s. Reconnecting in 3s...", e)
            await asyncio.sleep(3)
        finally:
            if client is not None:
                try:
                    await client.aclose()
                except Exception:
                    pass
