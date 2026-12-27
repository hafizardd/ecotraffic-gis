"""Bounded, best-effort client telemetry. Never trusted for billing/security decisions."""

import os
import time
from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.observability.metrics import BROWSER_EVENTS, BROWSER_TIME

router = APIRouter()
NAMES = Literal[
    "fetch_headers",
    "fetch_body",
    "video_load_event",
    "video_error",
    "video_loading_timeout",
    "video_fallback_stalls",
    "video_fallback_no_progress",
    "video_fallback_player_error",
    "video_fallback_unavailable",
    "video_fallback_unsupported",
    "page_load",
    "web_vital_lcp",
    "web_vital_fcp",
    "web_vital_inp",
    "web_vital_ttfb",
    "web_vital_cls",
    "js_error",
    "unhandled_rejection",
]
ROUTES = Literal[
    "cameras",
    "segments",
    "emissions",
    "spatial",
    "analytics",
    "chat",
    "other",
    "page",
    "video",
]


class BrowserEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: NAMES
    route: ROUTES
    outcome: Literal["ok", "error", "aborted", "timeout"]
    duration_ms: float = Field(ge=0, le=3600000, allow_inf_nan=False)


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    events: list[BrowserEvent] = Field(min_length=1, max_length=20)


_tokens = 60.0
_updated = time.monotonic()


@router.post("/api/telemetry", include_in_schema=False)
async def telemetry(request: Request):
    global _tokens, _updated
    if os.getenv("BROWSER_TELEMETRY_ENABLED", "false").lower() != "true":
        return Response(status_code=204)
    origin = (request.headers.get("origin") or "").rstrip("/")
    origins = {
        item.strip().rstrip("/")
        for item in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
        if item.strip()
    }
    if origin not in origins:
        return Response(status_code=403)
    # Per-process aggregate cap; ingress should additionally enforce a per-IP limit.
    now = time.monotonic()
    _tokens = min(60, _tokens + (now - _updated) * 10)
    _updated = now
    if _tokens < 1:
        return Response(status_code=429)
    _tokens -= 1
    payload = bytearray()
    async for chunk in request.stream():
        payload.extend(chunk)
        if len(payload) > 8192:
            return Response(status_code=413)
    try:
        batch = Batch.model_validate_json(bytes(payload))
    except (ValueError, ValidationError):
        return Response(status_code=422)
    for event in batch.events:
        labels = (event.name, event.route, event.outcome)
        BROWSER_EVENTS.labels(*labels).inc()
        BROWSER_TIME.labels(*labels).observe(event.duration_ms / 1000)
    return Response(status_code=204)
