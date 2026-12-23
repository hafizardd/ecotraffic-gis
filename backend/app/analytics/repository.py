"""Analytics over versioned SegmentEmission facts; all rate aggregation is SQL.

The system monitors one camera and one road segment, so every query is scoped to
that segment. Temporal samples are averaged per segment; no camera estimates or
synthetic backfills are silently mixed into observed segment analytics.
"""

import uuid
from collections.abc import AsyncIterator
from datetime import datetime

from sqlalchemy import Float, Row, RowMapping, Select, cast, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics.domain import HISTORY_SORTS, VEHICLE_KEYS, AnalyticsFilter
from app.cameras.model import Camera
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission
from app.emissions.repository import rate, source_mode_expression
from app.segments.domain import SEGMENT_ID
from app.segments.model import CameraRoadSegment, RoadSegment

_DELETE_BATCH_SIZE = 2000


def source_scope(mode):
    """Source provenance is independent from observation quality and date."""
    active_segments = (
        select(CameraRoadSegment.road_segment_id)
        .join(Camera, Camera.id == CameraRoadSegment.camera_id)
        .where(
            CameraRoadSegment.is_active.is_(True),
            Camera.is_active.is_(True),
            Camera.data_source == "LIVE",
        )
    )
    live = (source_mode_expression() == "LIVE") & SegmentEmission.road_segment_id.in_(
        active_segments
    )
    if mode == "ACTIVE_LIVE":
        return live
    if mode == "CSV_AND_LIVE":
        return (source_mode_expression() == "CSV_HISTORY") | live
    if mode == "HISTORICAL":
        return source_mode_expression() == "CSV_HISTORY"
    return source_mode_expression() == mode


def fact_query(filters: AnalyticsFilter, *, latest: bool = False):
    stmt = select(
        SegmentEmission,
        RoadSegment.road_segment_id.label("segment_id"),
        RoadSegment.name.label("segment_name"),
        # The single segment is its own location label; clients still read these keys.
        RoadSegment.road_segment_id.label("corridor_id"),
        RoadSegment.name.label("corridor_name"),
        source_mode_expression().label("source_mode"),
    ).join(RoadSegment, SegmentEmission.road_segment_id == RoadSegment.id)
    stmt = stmt.where(source_mode_expression().notin_(["SYNTHETIC"]))
    if filters.segment_id:
        stmt = stmt.where(RoadSegment.road_segment_id == filters.segment_id)
    if filters.quality_status in ("observed", "estimated"):
        # Mirrors serialize_fact: a null semantics value is "observed", not excluded.
        estimated = (
            func.coalesce(SegmentEmission.vehicle_count_semantics, "")
            == "snapshot_occupancy"
        )
        stmt = stmt.where(
            estimated if filters.quality_status == "estimated" else ~estimated
        )
    if filters.source_mode:
        stmt = stmt.where(source_scope(filters.source_mode))
    if latest:
        stmt = stmt.where(
            RoadSegment.id.in_(
                select(CameraRoadSegment.road_segment_id)
                .join(Camera, Camera.id == CameraRoadSegment.camera_id)
                .where(
                    CameraRoadSegment.is_active.is_(True), Camera.is_active.is_(True)
                )
            )
        )
        return stmt.distinct(SegmentEmission.road_segment_id).order_by(
            SegmentEmission.road_segment_id,
            SegmentEmission.period_end.desc(),
            SegmentEmission.calculation_version.desc(),
            SegmentEmission.calculated_at.desc(),
        )
    stmt = stmt.where(
        SegmentEmission.period_start >= filters.start,
        SegmentEmission.period_start < filters.end,
    )
    # A recalculation replaces an analytical sample, it does not add another one.
    return stmt.distinct(
        SegmentEmission.road_segment_id, SegmentEmission.period_start
    ).order_by(
        SegmentEmission.road_segment_id,
        SegmentEmission.period_start,
        SegmentEmission.calculation_version.desc(),
        SegmentEmission.calculated_at.desc(),
    )


def segment_means(filters: AnalyticsFilter, bucket_seconds: int | None = None):
    facts = fact_query(filters).cte("facts")
    keys = [facts.c.segment_id, facts.c.segment_name]
    if bucket_seconds:
        keys.insert(
            0,
            func.to_timestamp(
                func.floor(func.extract("epoch", facts.c.period_start) / bucket_seconds)
                * bucket_seconds
            ).label("timestamp"),
        )
    return (
        select(
            *keys,
            *[
                func.avg(rate(facts.c.pollutant_totals_g_h, p)).label(
                    f"{p.lower()}_kg_h"
                )
                for p in POLLUTANTS
            ],
            func.count().label("sample_count"),
            func.max(
                func.coalesce(
                    cast(
                        facts.c.ahp_metadata["observed_at"].astext,
                        facts.c.period_end.type,
                    ),
                    facts.c.period_end,
                )
            ).label("observed_at"),
            func.count()
            .filter(facts.c.vehicle_count_semantics == "snapshot_occupancy")
            .label("estimated_sample_count"),
        )
        .group_by(*keys)
        .cte("segment_means")
    )


def trend_query(filters: AnalyticsFilter, seconds: int):
    means = segment_means(filters, seconds)
    return (
        select(
            means.c.timestamp,
            *[
                func.sum(means.c[f"{p.lower()}_kg_h"]).label(f"{p.lower()}_kg_h")
                for p in POLLUTANTS
            ],
            func.count().label("segment_count"),
            func.sum(means.c.sample_count).label("sample_count"),
            func.sum(means.c.estimated_sample_count).label("estimated_sample_count"),
        )
        .group_by(means.c.timestamp)
        .order_by(means.c.timestamp)
    )


def composition_query(filters: AnalyticsFilter):
    means = segment_means(filters)
    return select(
        *[func.sum(means.c[f"{p.lower()}_kg_h"]).label(p) for p in POLLUTANTS],
        func.sum(means.c.sample_count).label("sample_count"),
        func.sum(means.c.estimated_sample_count).label("estimated_sample_count"),
    )


def vehicle_segment_means(filters: AnalyticsFilter, bucket_seconds: int | None = None):
    """Per-segment mean volume/VKT per vehicle type, optionally bucketed in time."""
    facts = fact_query(filters).cte("facts")
    keys = [facts.c.segment_id, facts.c.segment_name]
    if bucket_seconds:
        keys.insert(
            0,
            func.to_timestamp(
                func.floor(func.extract("epoch", facts.c.period_start) / bucket_seconds)
                * bucket_seconds
            ).label("timestamp"),
        )
    return (
        select(
            *keys,
            *[
                func.avg(cast(facts.c.volume_per_hour[key].astext, Float)).label(
                    f"{key}_veh_h"
                )
                for key in VEHICLE_KEYS
            ],
            *[
                func.avg(cast(facts.c.vkt_km_h[key].astext, Float)).label(f"{key}_vkt")
                for key in VEHICLE_KEYS
            ],
            func.count().label("sample_count"),
            func.count()
            .filter(facts.c.vehicle_count_semantics == "snapshot_occupancy")
            .label("estimated_sample_count"),
        )
        .group_by(*keys)
        .cte("vehicle_means")
    )


def vehicle_totals_query(filters: AnalyticsFilter):
    means = vehicle_segment_means(filters)
    return select(
        *[
            func.sum(means.c[f"{key}_veh_h"]).label(f"{key}_veh_h")
            for key in VEHICLE_KEYS
        ],
        *[func.sum(means.c[f"{key}_vkt"]).label(f"{key}_vkt") for key in VEHICLE_KEYS],
        func.sum(means.c.sample_count).label("sample_count"),
        func.sum(means.c.estimated_sample_count).label("estimated_sample_count"),
    )


def vehicle_series_query(filters: AnalyticsFilter, seconds: int):
    means = vehicle_segment_means(filters, seconds)
    return (
        select(
            means.c.timestamp,
            *[
                func.sum(means.c[f"{key}_veh_h"]).label(f"{key}_veh_h")
                for key in VEHICLE_KEYS
            ],
            func.count().label("segment_count"),
        )
        .group_by(means.c.timestamp)
        .order_by(means.c.timestamp)
    )


def _history_order_by(facts, sort: str, order: str):
    column = facts.c[HISTORY_SORTS[sort]]
    ordering = column.asc() if order == "asc" else column.desc()
    return ordering, facts.c.segment_id


def history_query(
    filters: AnalyticsFilter, sort: str = "period_start", order: str = "desc"
):
    facts = fact_query(filters).cte("facts")
    return select(facts).order_by(*_history_order_by(facts, sort, order))


def history_id_query(
    filters: AnalyticsFilter, sort: str = "period_start", order: str = "desc"
):
    """Same ordered, deduped facts as ``history_query`` but ids + segment ids only."""
    facts = fact_query(filters).cte("facts")
    return select(facts.c.id, facts.c.segment_id).order_by(
        *_history_order_by(facts, sort, order)
    )


class AnalyticsRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def period_bounds(
        self, source_mode: str
    ) -> tuple[datetime | None, datetime | None]:
        """First and last moment the monitored segment has facts for."""
        bounds = (
            select(
                func.min(SegmentEmission.period_start),
                func.max(SegmentEmission.period_end),
            )
            .join(RoadSegment)
            .where(RoadSegment.road_segment_id == SEGMENT_ID)
        )
        if source_mode:
            bounds = bounds.where(source_scope(source_mode))
        first, last = (await self.db.execute(bounds)).one()
        return first, last

    async def segment_name(self) -> str | None:
        result = await self.db.execute(
            select(RoadSegment.name)
            .where(RoadSegment.road_segment_id == SEGMENT_ID)
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def latest_facts(self, filters: AnalyticsFilter) -> list[RowMapping]:
        facts = fact_query(filters, latest=True).cte("latest_facts")
        return await self._rows(select(facts))

    async def trend(self, filters: AnalyticsFilter, seconds: int) -> list[RowMapping]:
        return await self._rows(trend_query(filters, seconds))

    async def composition(self, filters: AnalyticsFilter) -> RowMapping:
        return (await self.db.execute(composition_query(filters))).mappings().one()

    async def vehicle_totals(self, filters: AnalyticsFilter) -> RowMapping:
        return (await self.db.execute(vehicle_totals_query(filters))).mappings().one()

    async def vehicle_series(
        self, filters: AnalyticsFilter, seconds: int
    ) -> list[RowMapping]:
        return await self._rows(vehicle_series_query(filters, seconds))

    async def count_history(self, filters: AnalyticsFilter) -> int:
        facts = history_id_query(filters).order_by(None).subquery()
        result = await self.db.execute(select(func.count()).select_from(facts))
        return result.scalar_one()

    async def history_page(
        self, filters: AnalyticsFilter, sort: str, order: str, page: int, page_size: int
    ) -> list[RowMapping]:
        query = history_query(filters, sort, order)
        return await self._rows(query.offset((page - 1) * page_size).limit(page_size))

    async def stream_history(
        self, filters: AnalyticsFilter
    ) -> AsyncIterator[RowMapping]:
        query = history_query(filters).execution_options(yield_per=500)
        stream = await self.db.stream(query)
        try:
            async for row in stream.mappings():
                yield row
        finally:
            await stream.close()

    async def history_ids(
        self, filters: AnalyticsFilter, sort: str, order: str, offset: int, limit: int
    ) -> list[Row[tuple[uuid.UUID, str]]]:
        # Same ordered facts the history table shows, so deletes stay on-screen.
        query = history_id_query(filters, sort, order).offset(offset).limit(limit)
        return list((await self.db.execute(query)).all())

    async def delete(self, ids: list[uuid.UUID]) -> int:
        deleted = 0
        for index in range(0, len(ids), _DELETE_BATCH_SIZE):
            result = await self.db.execute(
                delete(SegmentEmission).where(
                    SegmentEmission.id.in_(ids[index : index + _DELETE_BATCH_SIZE])
                )
            )
            deleted += result.rowcount or 0  # ty: ignore[missing-attribute]
        await self.db.commit()
        return deleted

    async def _rows(self, query: Select) -> list[RowMapping]:
        return list((await self.db.execute(query)).mappings().all())
