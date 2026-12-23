import logging
from collections.abc import AsyncGenerator
from datetime import datetime
from typing import Annotated, Literal

from fastapi import Depends, Query
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics.domain import AnalyticsFilter
from app.analytics.repository import AnalyticsRepository
from app.analytics.service import AnalyticsService
from app.core.database import DbSession
from app.core.errors import Unavailable
from app.live.dependencies import LiveRepositoryDep

logger = logging.getLogger(__name__)


async def analytics_db(db: DbSession) -> AsyncGenerator[AsyncSession]:
    try:
        yield db
    except SQLAlchemyError as exc:
        logger.exception("emission_analytics_database_unavailable")
        raise Unavailable("Emission analytics database unavailable") from exc


async def get_analytics_service(
    db: Annotated[AsyncSession, Depends(analytics_db, scope="function")],
    live: LiveRepositoryDep,
) -> AnalyticsService:
    return AnalyticsService(AnalyticsRepository(db), live)


AnalyticsServiceDep = Annotated[AnalyticsService, Depends(get_analytics_service)]


class FilterParams:
    """Shared filters for the single monitored segment; no segment/corridor selection."""

    def __init__(
        self,
        from_: datetime | None = Query(None, alias="from"),
        to: datetime | None = Query(None),
        quality_status: Literal["observed", "estimated"] | None = Query(None),
        source_mode: str | None = Query(None, max_length=40),
        newest: bool = Query(True),
    ) -> None:
        self.from_ = from_
        self.to = to
        self.quality_status = quality_status
        self.source_mode = source_mode
        self.newest = newest


async def get_filters(
    service: AnalyticsServiceDep, params: Annotated[FilterParams, Depends()]
) -> AnalyticsFilter:
    return await service.resolve_filters(
        params.from_,
        params.to,
        params.quality_status,
        "CSV_AND_LIVE" if params.source_mode is None else params.source_mode,
        params.newest,
    )


async def get_history_filters(
    service: AnalyticsServiceDep, params: Annotated[FilterParams, Depends()]
) -> AnalyticsFilter:
    """The history table and its exports always show the live camera's own facts."""
    return await service.resolve_filters(
        params.from_, params.to, params.quality_status, "ACTIVE_LIVE", params.newest
    )


FiltersDep = Annotated[AnalyticsFilter, Depends(get_filters)]
HistoryFiltersDep = Annotated[AnalyticsFilter, Depends(get_history_filters)]
