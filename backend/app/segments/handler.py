from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.core.database import ReadDbSession
from app.segments import service

router = APIRouter(prefix="/api/segments", tags=["segments"])


@router.get("/geojson")
async def get_segments_geojson(db: ReadDbSession):
    return JSONResponse(await service.geojson(db))


@router.get("/diagnostics")
async def get_segment_diagnostics(db: ReadDbSession):
    return await service.diagnostics(db)
