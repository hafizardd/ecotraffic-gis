from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.segments.dependencies import SegmentServiceDep

router = APIRouter(prefix="/api/segments", tags=["segments"])


@router.get("/geojson")
async def get_segments_geojson(service: SegmentServiceDep):
    return JSONResponse(await service.geojson())


@router.get("/diagnostics")
async def get_segment_diagnostics(service: SegmentServiceDep):
    return await service.diagnostics()
