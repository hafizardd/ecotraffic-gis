import logging
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Literal

from fastapi import Depends, Query
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics import service
from app.analytics.domain import AnalyticsFilter
from app.core.database import DbSession, ReadDbSession
from app.core.errors import Unavailable

logger = logging.getLogger(__name__)


async def analytics_db(db: DbSession) -> AsyncGenerator[AsyncSession]:
    try:
        yield db
    except SQLAlchemyError as exc:
        logger.exception("emission_analytics_database_unavailable")
        raise Unavailable("Emission analytics database unavailable") from exc


async def read_analytics_db(db: ReadDbSession) -> AsyncGenerator[AsyncSession]:
    try:
        yield db
    except SQLAlchemyError as exc:
        logger.exception("emission_analytics_database_unavailable")
        raise Unavailable("Emission analytics database unavailable") from exc


AnalyticsDb = Annotated[AsyncSession, Depends(analytics_db, scope="function")]
ReadAnalyticsDb = Annotated[AsyncSession, Depends(read_analytics_db, scope="function")]


@dataclass(frozen=True, slots=True)
class FilterParams:
    """Shared filters for the single monitored segment; no segment/corridor selection."""

    from_: Annotated[datetime | None, Query(alias="from")] = None
    to: Annotated[datetime | None, Query()] = None
    quality_status: Annotated[Literal["observed", "estimated"] | None, Query()] = None
    source_mode: Annotated[str | None, Query(max_length=40)] = None
    newest: Annotated[bool, Query()] = True


async def get_filters(
    db: ReadAnalyticsDb, params: Annotated[FilterParams, Depends()]
) -> AnalyticsFilter:
    return await service.resolve_filters(
        db,
        params.from_,
        params.to,
        params.quality_status,
        "CSV_AND_LIVE" if params.source_mode is None else params.source_mode,
        params.newest,
    )


async def get_latest_filters(
    db: ReadAnalyticsDb, params: Annotated[FilterParams, Depends()]
) -> AnalyticsFilter:
    """The latest fact ignores dates, so skip the query that finds the newest range."""
    return await service.resolve_filters(
        db,
        params.from_,
        params.to,
        params.quality_status,
        "CSV_AND_LIVE" if params.source_mode is None else params.source_mode,
        newest=False,
    )


async def get_history_filters(
    db: ReadAnalyticsDb, params: Annotated[FilterParams, Depends()]
) -> AnalyticsFilter:
    """The history table and its exports always show the live camera's own facts."""
    return await service.resolve_filters(
        db, params.from_, params.to, params.quality_status, "ACTIVE_LIVE", params.newest
    )


FiltersDep = Annotated[AnalyticsFilter, Depends(get_filters)]
LatestFiltersDep = Annotated[AnalyticsFilter, Depends(get_latest_filters)]
HistoryFiltersDep = Annotated[AnalyticsFilter, Depends(get_history_filters)]
