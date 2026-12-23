import asyncio
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import (
    analytics_emissions,
    bangjo,
)
from app.cameras.handler import router as cameras_router
from app.core.config import settings
from app.core.errors import AppError
from app.core.redis import close_redis
from app.emissions.handler import router as emissions_router
from app.live.handler import manager
from app.live.handler import router as live_router
from app.live.repository.memory import live_hub
from app.live.worker import relay_emissions
from app.observability.browser import router as telemetry_router
from app.observability.http import MetricsMiddleware
from app.observability.logging import configure_logging
from app.observability.metrics import start_exporter
from app.segments.handler import router as segments_router

configure_logging()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    start_exporter()
    live_hub.bind_broadcaster(asyncio.get_running_loop(), manager.broadcast)

    subscriber_task: asyncio.Task | None = None
    if not settings.is_lite_mode and settings.REDIS_URL:
        subscriber_task = asyncio.create_task(relay_emissions(manager.broadcast))
    else:
        logger.info(
            "Redis subscriber disabled (using in-memory live hub or lite mode)."
        )

    tracker_stop: threading.Event | None = None
    if settings.should_run_embedded_tracker and settings.track_cams_list:
        from app.workers.tracking_worker import run_camera_loop

        tracker_stop = threading.Event()
        for cam_id in settings.track_cams_list:
            thread = threading.Thread(
                target=run_camera_loop,
                args=(cam_id, tracker_stop),
                name=f"tracker-{cam_id}",
                daemon=True,
            )
            thread.start()
        logger.info(
            "Embedded live tracker started for cameras: %s", settings.track_cams_list
        )

    try:
        yield
    finally:
        if tracker_stop is not None:
            tracker_stop.set()
        if subscriber_task is not None:
            subscriber_task.cancel()
            try:
                await subscriber_task
            except asyncio.CancelledError:
                pass
        live_hub.unbind_broadcaster()
        await close_redis()


app = FastAPI(
    title="EcoTraffic GIS",
    description="Real-time vehicle carbon emission monitoring for Yogyakarta",
    version="0.2.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url="/redoc" if settings.DEBUG else None,
    lifespan=lifespan,
)

app.add_middleware(MetricsMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    expose_headers=["X-Request-ID"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(telemetry_router)
app.include_router(cameras_router)
app.include_router(emissions_router)
app.include_router(analytics_emissions.router)
app.include_router(segments_router)
app.include_router(bangjo.router)
app.include_router(live_router)


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """Ensure 500 responses still include CORS headers for allowed origins."""
    logger.exception(
        "unhandled_exception",
        extra={"path": request.url.path, "method": request.method},
    )
    headers: dict[str, str] = {}
    origin = request.headers.get("origin")
    if origin and origin in settings.cors_origins_list:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Vary"] = "Origin"
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal Server Error"},
        headers=headers,
    )


@app.get("/health")
async def health():
    """Quick health check - used by Docker, HF Spaces, Render, and monitoring."""
    return {
        "status": "ok",
        "mode": settings.DEPLOY_MODE,
        "embedded_tracker": settings.should_run_embedded_tracker,
        "track_cams": settings.track_cams_list,
    }
