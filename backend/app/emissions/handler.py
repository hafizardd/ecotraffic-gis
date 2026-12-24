from fastapi import APIRouter, Query

from app.core.database import ReadDbSession
from app.emissions.schema import (
    CameraEmissionsResponse,
    EmissionSummaryResponse,
    SegmentEmissionMapItem,
    SegmentEmissionResponse,
)
from app.emissions.service import emission as service

router = APIRouter(tags=["emissions"])


@router.get(
    "/api/cameras/{camera_id}/emissions", response_model=CameraEmissionsResponse
)
async def get_camera_emissions(
    camera_id: str,
    db: ReadDbSession,
    limit: int = Query(default=50, ge=1, le=500),
):
    """
    Returns the last N emission records for one camera.
    The frontend chart reads this on panel open.
    """
    return await service.camera_history(db, camera_id, limit)


@router.get("/api/emissions/summary", response_model=EmissionSummaryResponse)
async def get_emissions_summary(db: ReadDbSession):
    """
    Returns the latest aggregated emission window and vehicle counts for the
    single monitored CCTV. Used by the global counter at the top of the dashboard.
    """
    return await service.summary(db)


@router.get("/api/emissions/map", response_model=list[SegmentEmissionMapItem])
async def get_segment_emission_map(db: ReadDbSession):
    return await service.segment_map(db)


@router.get("/api/emissions/segments/history")
async def get_segment_emission_history(
    db: ReadDbSession,
    segment_id: str | None = Query(default=None),
    from_: str | None = Query(default=None, alias="from"),
    to: str | None = Query(default=None),
    bucket: str = Query(default="hour"),
):
    """Hourly history view (read-only, no new table in v1).

    hour_bucket = date_trunc('hour', period_end); hourly values use avg()
    (rate samples), never sum().
    """
    return await service.segment_history(db, segment_id, from_, to, bucket)


# Last, so the fixed paths above are not read as a segment id.
@router.get("/api/emissions/{road_segment_id}", response_model=SegmentEmissionResponse)
async def get_segment_emission(road_segment_id: str, db: ReadDbSession):
    return await service.segment_detail(db, road_segment_id)
