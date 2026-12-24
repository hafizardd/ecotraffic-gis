"""Segment emission analytics and exports with one shared filter contract."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from app.analytics import service
from app.analytics.dependencies import (
    AnalyticsDb,
    FilterParams,
    FiltersDep,
    HistoryFiltersDep,
    LatestFiltersDep,
    ReadAnalyticsDb,
)
from app.analytics.schema import (
    EmissionCompositionResponse,
    EmissionHistoryCursorResponse,
    EmissionHistoryDeleteResponse,
    EmissionHistoryPageResponse,
    EmissionTrendResponse,
    LatestSegmentEmissionsResponse,
    VehicleAnalyticsResponse,
)
from app.core.errors import InvalidInput
from app.live.dependencies import LiveStoreDep

router = APIRouter(prefix="/api/analytics/emissions", tags=["emission-analytics"])


@router.get("/latest", response_model=LatestSegmentEmissionsResponse)
async def latest(db: ReadAnalyticsDb, filters: LatestFiltersDep):
    return await service.latest(db, filters)


@router.get("/trend", response_model=EmissionTrendResponse)
async def trend(
    db: ReadAnalyticsDb, filters: FiltersDep, bucket: str | None = Query(None)
):
    return await service.trend(db, filters, bucket)


@router.get("/composition", response_model=EmissionCompositionResponse)
async def composition(db: ReadAnalyticsDb, filters: FiltersDep):
    return await service.composition(db, filters)


@router.get("/vehicles", response_model=VehicleAnalyticsResponse)
async def vehicles(
    db: ReadAnalyticsDb, filters: FiltersDep, bucket: str | None = Query(None)
):
    return await service.vehicles(db, filters, bucket)


@router.get(
    "/history",
    response_model=EmissionHistoryPageResponse | EmissionHistoryCursorResponse,
)
async def history(
    db: ReadAnalyticsDb,
    params: Annotated[FilterParams, Depends()],
    page: int | None = Query(None, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    cursor: str | None = Query(None),
    sort: str = Query("period_start"),
    order: Literal["asc", "desc"] = "desc",
):
    if page is not None:
        if cursor is not None:
            raise InvalidInput("Cannot combine page and cursor pagination")
        filters = await service.resolve_filters(
            db,
            params.from_,
            params.to,
            params.quality_status,
            "ACTIVE_LIVE",
            params.newest,
        )
        return await service.history(db, filters, page, page_size, sort, order)
    return await service.history_cursor(
        db,
        start=params.from_,
        end=params.to,
        quality_status=params.quality_status,
        source_mode="ACTIVE_LIVE",
        cursor=cursor,
        page_size=page_size,
        sort=sort,
        order=order,
    )


@router.delete("/history", response_model=EmissionHistoryDeleteResponse)
async def delete_history(
    db: AnalyticsDb,
    live: LiveStoreDep,
    filters: HistoryFiltersDep,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    sort: str = Query("period_start"),
    order: Literal["asc", "desc"] = "desc",
    scope: Literal["beyond", "page"] = "beyond",
    dry_run: bool = False,
):
    return await service.delete_history(
        db, live, filters, page, page_size, sort, order, scope, dry_run
    )


@router.get("/export")
async def export(
    db: ReadAnalyticsDb,
    filters: HistoryFiltersDep,
    format: Literal["csv", "json"] = "csv",
):
    output = await service.export(db, filters, format)
    return StreamingResponse(
        iter(lambda: output.read(64 * 1024), ""),
        media_type="text/csv" if format == "csv" else "application/json",
        headers={
            "Content-Disposition": f'attachment; filename="emission-history.{format}"'
        },
        background=BackgroundTask(output.close),
    )
