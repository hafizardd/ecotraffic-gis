from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.models.camera import Camera
from app.models.emission import Emission
from app.models.emission_aggregate import EmissionAggregate
from app.schemas.emission import (
    CameraEmissionsResponse,
    EmissionRow,
    EmissionSummaryResponse,
    VehicleSummary,
)
from app.services.data_freshness import FreshnessPolicy, classify_freshness
from app.services.emission_aggregation import EMISSION_RATE_FIELDS

router = APIRouter(tags=["emissions"])


@router.get(
    "/api/cameras/{camera_id}/emissions", response_model=CameraEmissionsResponse
)
async def get_camera_emissions(
    camera_id: str,
    limit: int = Query(default=50, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    """
    Returns the last N emission records for one camera.
    The frontend chart reads this on panel open.
    """
    # Verify camera exists
    cam_result = await db.execute(select(Camera).where(Camera.camera_id == camera_id))
    camera = cam_result.scalar_one_or_none()
    if camera is None:
        raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")

    # Read aggregated windows plus existing legacy rows. New worker output is
    # aggregate-only, while rows created before this migration remain visible.
    aggregate_result = await db.execute(
        select(EmissionAggregate)
        .where(EmissionAggregate.camera_id == camera.id)
        .order_by(EmissionAggregate.period_end.desc())
        .limit(limit)
    )
    legacy_result = await db.execute(
        select(Emission)
        .where(Emission.camera_id == camera.id)
        .order_by(Emission.timestamp.desc())
        .limit(limit)
    )
    emissions = list(aggregate_result.scalars().all()) + list(
        legacy_result.scalars().all()
    )
    emissions.sort(key=_history_timestamp, reverse=True)
    emissions = emissions[:limit]
    emissions = list(reversed(emissions))  # oldest first for chart

    return CameraEmissionsResponse(
        camera_id=camera_id,
        total_records=len(emissions),
        emissions=[EmissionRow.model_validate(e) for e in emissions],
    )


@router.get("/api/emissions/summary", response_model=EmissionSummaryResponse)
async def get_emissions_summary(db: AsyncSession = Depends(get_db)):
    """
    Returns the latest aggregated emission window and vehicle counts for the
    single monitored CCTV. Used by the global counter at the top of the dashboard.
    """
    camera_pk = (
        await db.execute(
            select(Camera.id)
            .where(Camera.is_active.is_(True))
            .where(Camera.camera_id.in_(settings.track_cams_list))
            .order_by(Camera.created_at)
            .limit(1)
        )
    ).scalar_one_or_none()
    aggregate = None
    if camera_pk is not None:
        aggregate = (
            await db.execute(
                select(EmissionAggregate)
                .where(EmissionAggregate.camera_id == camera_pk)
                .order_by(EmissionAggregate.period_end.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

    last_updated = aggregate.period_end if aggregate is not None else None
    freshness = classify_freshness(
        last_updated,
        now=datetime.now(UTC),
        policy=FreshnessPolicy.from_settings(settings),
    )
    active = 1 if camera_pk is not None else 0
    return EmissionSummaryResponse(
        total_cameras_active=active,
        **{
            field: round(
                getattr(aggregate, field) if aggregate is not None else 0.0,
                2 if field.endswith("g_per_min") else 4,
            )
            for field in EMISSION_RATE_FIELDS
        },  # ty: ignore[invalid-argument-type]
        by_vehicle=VehicleSummary(
            car=aggregate.car if aggregate is not None else 0,
            motorcycle=aggregate.motorcycle if aggregate is not None else 0,
            bus=aggregate.bus if aggregate is not None else 0,
            truck=aggregate.truck if aggregate is not None else 0,
        ),
        last_updated=last_updated,
        active_cameras=active,
        live_cameras=active,
        historical_cameras=0,
        fresh_camera_states=1 if freshness.status.value == "fresh" else 0,
        stale_camera_states=1 if freshness.status.value == "stale" else 0,
        latest_observation_at=last_updated,
        latest_processing_at=last_updated,
        freshness_status=freshness.status.value,
    )


def _history_timestamp(emission: Emission | EmissionAggregate) -> datetime:
    if isinstance(emission, EmissionAggregate):
        return emission.period_end
    return emission.timestamp
