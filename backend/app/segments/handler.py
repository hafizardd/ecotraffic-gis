from fastapi import APIRouter

from app.core.database import ReadDbSession
from app.segments import service
from app.segments.schema import SegmentDiagnosticsResponse, SegmentFeatureCollection

router = APIRouter(prefix="/api/segments", tags=["segments"])


@router.get("/geojson", response_model=SegmentFeatureCollection)
async def get_segments_geojson(db: ReadDbSession):
    return await service.geojson(db)


@router.get("/diagnostics", response_model=SegmentDiagnosticsResponse)
async def get_segment_diagnostics(db: ReadDbSession):
    return await service.diagnostics(db)
