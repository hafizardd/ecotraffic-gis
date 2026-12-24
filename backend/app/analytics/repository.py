"""Analytics over versioned SegmentEmission facts; all rate aggregation is SQL.

The system monitors one camera and one road segment, so every query is scoped to
that segment. Temporal samples are averaged per segment; no camera estimates or
synthetic backfills are silently mixed into observed segment analytics.
"""

import uuid
from collections.abc import AsyncIterator
from datetime import datetime

from sqlalchemy import (
    Float,
    Row,
    RowMapping,
    Select,
    cast,
    delete,
    func,
    literal,
    select,
    tuple_,
)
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


_POSITIVE_SOURCE_MODES = frozenset(
    {"ACTIVE_LIVE", "CSV_AND_LIVE", "HISTORICAL", "LIVE", "CSV_HISTORY"}
)
_FULL_FACT_COLUMNS = (*SegmentEmission.__table__.columns,)
_HISTORY_CURSOR_COLUMNS = (
    *(
        col
        for col in SegmentEmission.__table__.columns
        if col.name not in {"raw_counts", "category_pollutant_breakdown_g_h"}
    ),
    literal(None).label("raw_counts"),
    literal(None).label("category_pollutant_breakdown_g_h"),
)
_MEANS_COLUMNS = (
    SegmentEmission.road_segment_id,
    SegmentEmission.period_start,
    SegmentEmission.period_end,
    SegmentEmission.pollutant_totals_g_h,
    SegmentEmission.vehicle_count_semantics,
    SegmentEmission.ahp_metadata,
)
_VEHICLE_COLUMNS = (
    SegmentEmission.road_segment_id,
    SegmentEmission.period_start,
    SegmentEmission.volume_per_hour,
    SegmentEmission.vkt_km_h,
    SegmentEmission.vehicle_count_semantics,
)
_ID_COLUMNS = (
    SegmentEmission.id,
    SegmentEmission.road_segment_id,
    SegmentEmission.period_start,
    SegmentEmission.period_end,
    SegmentEmission.calculation_version,
    SegmentEmission.calculated_at,
)


def _fact_base_query(
    *,
    source_mode: str | None,
    quality_status: str | None,
    segment_id: str | None,
    columns: tuple = _FULL_FACT_COLUMNS,
    include_metadata_labels: bool = True,
):
    extra = (
        (
            RoadSegment.road_segment_id.label("segment_id"),
            RoadSegment.name.label("segment_name"),
            # The single segment is its own location label; clients still read these keys.
            RoadSegment.road_segment_id.label("corridor_id"),
            RoadSegment.name.label("corridor_name"),
            source_mode_expression().label("source_mode"),
        )
        if include_metadata_labels
        else (RoadSegment.road_segment_id.label("segment_id"),)
    )
    stmt = (
        select(*columns, *extra)
        .select_from(SegmentEmission)
        .join(RoadSegment, SegmentEmission.road_segment_id == RoadSegment.id)
    )
    if source_mode not in _POSITIVE_SOURCE_MODES:
        stmt = stmt.where(source_mode_expression().notin_(["SYNTHETIC"]))
    if segment_id:
        stmt = stmt.where(RoadSegment.road_segment_id == segment_id)
    if quality_status in ("observed", "estimated"):
        # Mirrors serialize_fact: a null semantics value is "observed", not excluded.
        estimated = (
            func.coalesce(SegmentEmission.vehicle_count_semantics, "")
            == "snapshot_occupancy"
        )
        stmt = stmt.where(estimated if quality_status == "estimated" else ~estimated)
    if source_mode:
        stmt = stmt.where(source_scope(source_mode))
    return stmt


def fact_query(
    filters: AnalyticsFilter,
    *,
    latest: bool = False,
    columns: tuple = _FULL_FACT_COLUMNS,
    include_metadata_labels: bool = True,
):
    stmt = _fact_base_query(
        source_mode=filters.source_mode,
        quality_status=filters.quality_status,
        segment_id=filters.segment_id,
        columns=columns,
        include_metadata_labels=include_metadata_labels,
    )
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
    facts = fact_query(filters, columns=_MEANS_COLUMNS).cte("facts")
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


def vehicle_query(filters: AnalyticsFilter, bucket_seconds: int):
    """Per-segment mean volume/VKT, per time bucket and over the whole period.

    Both come from one scan of the facts. The whole-period row has no timestamp.
    """
    facts = fact_query(filters, columns=_VEHICLE_COLUMNS).cte("facts")
    bucket = func.to_timestamp(
        func.floor(func.extract("epoch", facts.c.period_start) / bucket_seconds)
        * bucket_seconds
    )
    # Named first: Postgres would not match the bound parameters in GROUP BY.
    samples = select(facts, bucket.label("timestamp")).cte("samples")
    segment = [samples.c.segment_id, samples.c.segment_name]
    means = (
        select(
            samples.c.timestamp,
            *segment,
            *[
                func.avg(cast(samples.c.volume_per_hour[key].astext, Float)).label(
                    f"{key}_veh_h"
                )
                for key in VEHICLE_KEYS
            ],
            *[
                func.avg(cast(samples.c.vkt_km_h[key].astext, Float)).label(
                    f"{key}_vkt"
                )
                for key in VEHICLE_KEYS
            ],
            func.count().label("sample_count"),
            func.count()
            .filter(samples.c.vehicle_count_semantics == "snapshot_occupancy")
            .label("estimated_sample_count"),
        )
        .group_by(
            func.grouping_sets(tuple_(samples.c.timestamp, *segment), tuple_(*segment))
        )
        .cte("vehicle_means")
    )
    return (
        select(
            means.c.timestamp,
            *[
                func.sum(means.c[f"{key}_veh_h"]).label(f"{key}_veh_h")
                for key in VEHICLE_KEYS
            ],
            *[
                func.sum(means.c[f"{key}_vkt"]).label(f"{key}_vkt")
                for key in VEHICLE_KEYS
            ],
            func.count().label("segment_count"),
            func.max(means.c.segment_name).label("segment_name"),
            func.sum(means.c.sample_count).label("sample_count"),
            func.sum(means.c.estimated_sample_count).label("estimated_sample_count"),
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
    """Same ordered, deduped facts as ``history_query`` but ids + sort keys only."""
    facts = fact_query(
        filters,
        columns=_ID_COLUMNS,
        include_metadata_labels=(sort != "period_start"),
    ).cte("facts")
    return select(facts.c.id, facts.c.segment_id).order_by(
        *_history_order_by(facts, sort, order)
    )


async def period_bounds(
    db: AsyncSession, source_mode: str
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
    first, last = (await db.execute(bounds)).one()
    return first, last


async def latest_facts(db: AsyncSession, filters: AnalyticsFilter) -> list[RowMapping]:
    facts = fact_query(filters, latest=True).cte("latest_facts")
    return await _rows(db, select(facts))


async def trend(
    db: AsyncSession, filters: AnalyticsFilter, seconds: int
) -> list[RowMapping]:
    return await _rows(db, trend_query(filters, seconds))


async def composition(db: AsyncSession, filters: AnalyticsFilter) -> RowMapping:
    return (await db.execute(composition_query(filters))).mappings().one()


async def vehicle_totals_and_series(
    db: AsyncSession, filters: AnalyticsFilter, seconds: int
) -> tuple[dict, list[dict]]:
    """Every total is None when the period has no facts."""
    query = vehicle_query(filters, seconds)
    totals: dict = dict.fromkeys(query.selected_columns.keys())
    series = []
    fields = ["timestamp", *[f"{key}_veh_h" for key in VEHICLE_KEYS], "segment_count"]
    for row in await _rows(db, query):
        if row["timestamp"] is None:
            totals = dict(row)
        else:
            series.append({field: row[field] for field in fields})
    return totals, series


async def count_history(db: AsyncSession, filters: AnalyticsFilter) -> int:
    stmt = _fact_base_query(
        source_mode=filters.source_mode,
        quality_status=filters.quality_status,
        segment_id=filters.segment_id,
        columns=(),
        include_metadata_labels=False,
    ).where(
        SegmentEmission.period_start >= filters.start,
        SegmentEmission.period_start < filters.end,
    )
    stmt = stmt.with_only_columns(
        func.count(
            func.distinct(
                tuple_(SegmentEmission.road_segment_id, SegmentEmission.period_start)
            )
        )
    )
    result = await db.execute(stmt)
    return int(result.scalar_one())


async def history_cursor(
    db: AsyncSession,
    *,
    source_mode: str,
    quality_status: str | None,
    segment_id: str | None,
    start: datetime | None,
    end: datetime | None,
    cursor: datetime | None,
    order: str,
    page_size: int,
) -> tuple[list[RowMapping], bool]:
    """One cursor page of deduplicated facts ordered by ``period_start``.

    Relies on the single monitored segment so DISTINCT ON aligns with
    ``uq_segment_emission_period_version`` and Postgres stops after
    ``page_size + 1`` rows without sorting, counting, or offsetting.
    """
    stmt = _fact_base_query(
        source_mode=source_mode,
        quality_status=quality_status,
        segment_id=segment_id,
        columns=_HISTORY_CURSOR_COLUMNS,
    )
    if start is not None:
        stmt = stmt.where(SegmentEmission.period_start >= start)
    if end is not None:
        stmt = stmt.where(SegmentEmission.period_start < end)
    if cursor is not None:
        stmt = stmt.where(
            SegmentEmission.period_start < cursor
            if order == "desc"
            else SegmentEmission.period_start > cursor
        )
    period_order = (
        SegmentEmission.period_start.desc()
        if order == "desc"
        else SegmentEmission.period_start.asc()
    )
    stmt = (
        stmt.distinct(SegmentEmission.road_segment_id, SegmentEmission.period_start)
        .order_by(
            SegmentEmission.road_segment_id,
            period_order,
            SegmentEmission.calculation_version.desc(),
            SegmentEmission.calculated_at.desc(),
        )
        .limit(page_size + 1)
    )
    rows = await _rows(db, stmt)
    has_more = len(rows) > page_size
    return rows[:page_size], has_more


async def history_page(
    db: AsyncSession,
    filters: AnalyticsFilter,
    sort: str,
    order: str,
    page: int,
    page_size: int,
) -> tuple[list[RowMapping], int]:
    """One page of facts and how many there are on all pages."""
    query = history_query(filters, sort, order).add_columns(
        func.count().over().label("total_count")
    )
    rows = await _rows(db, query.offset((page - 1) * page_size).limit(page_size))
    if rows:
        return rows, rows[0]["total_count"]
    # A page past the end has no row to carry the count.
    return rows, await count_history(db, filters) if page > 1 else 0


async def stream_history(
    db: AsyncSession, filters: AnalyticsFilter
) -> AsyncIterator[RowMapping]:
    query = history_query(filters).execution_options(yield_per=500)
    stream = await db.stream(query)
    try:
        async for row in stream.mappings():
            yield row
    finally:
        await stream.close()


async def history_ids(
    db: AsyncSession,
    filters: AnalyticsFilter,
    sort: str,
    order: str,
    offset: int,
    limit: int,
) -> list[Row[tuple[uuid.UUID, str]]]:
    # Same ordered facts the history table shows, so deletes stay on-screen.
    query = history_id_query(filters, sort, order).offset(offset).limit(limit)
    return list((await db.execute(query)).all())


async def delete_facts(db: AsyncSession, ids: list[uuid.UUID]) -> int:
    deleted = 0
    for index in range(0, len(ids), _DELETE_BATCH_SIZE):
        result = await db.execute(
            delete(SegmentEmission).where(
                SegmentEmission.id.in_(ids[index : index + _DELETE_BATCH_SIZE])
            )
        )
        deleted += result.rowcount or 0  # ty: ignore[missing-attribute]
    await db.commit()
    return deleted


async def _rows(db: AsyncSession, query: Select) -> list[RowMapping]:
    return list((await db.execute(query)).mappings().all())
