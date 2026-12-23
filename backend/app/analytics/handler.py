"""Segment emission analytics and exports with one shared filter contract."""

from typing import Literal

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from app.analytics.dependencies import (
    AnalyticsServiceDep,
    FiltersDep,
    HistoryFiltersDep,
)

router = APIRouter(prefix="/api/analytics/emissions", tags=["emission-analytics"])


@router.get("/latest")
async def latest(service: AnalyticsServiceDep, filters: FiltersDep):
    return await service.latest(filters)


@router.get("/trend")
async def trend(
    service: AnalyticsServiceDep, filters: FiltersDep, bucket: str | None = Query(None)
):
    return await service.trend(filters, bucket)


@router.get("/composition")
async def composition(service: AnalyticsServiceDep, filters: FiltersDep):
    return await service.composition(filters)


@router.get("/vehicles")
async def vehicles(
    service: AnalyticsServiceDep, filters: FiltersDep, bucket: str | None = Query(None)
):
    return await service.vehicles(filters, bucket)


@router.get("/history")
async def history(
    service: AnalyticsServiceDep,
    filters: HistoryFiltersDep,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    sort: str = Query("period_start"),
    order: Literal["asc", "desc"] = "desc",
):
    return await service.history(filters, page, page_size, sort, order)


@router.delete("/history")
async def delete_history(
    service: AnalyticsServiceDep,
    filters: HistoryFiltersDep,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    sort: str = Query("period_start"),
    order: Literal["asc", "desc"] = "desc",
    scope: Literal["beyond", "page"] = "beyond",
    dry_run: bool = False,
):
    return await service.delete_history(
        filters, page, page_size, sort, order, scope, dry_run
    )


@router.get("/export")
async def export(
    service: AnalyticsServiceDep,
    filters: HistoryFiltersDep,
    format: Literal["csv", "json"] = "csv",
):
    output = await service.export(filters, format)
    return StreamingResponse(
        iter(lambda: output.read(64 * 1024), ""),
        media_type="text/csv" if format == "csv" else "application/json",
        headers={
            "Content-Disposition": f'attachment; filename="emission-history.{format}"'
        },
        background=BackgroundTask(output.close),
    )
