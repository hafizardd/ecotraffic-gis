import csv
import json
import logging
from datetime import UTC, datetime, timedelta
from tempfile import SpooledTemporaryFile

from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics import repository
from app.analytics.domain import (
    EXPORT_FIELDS,
    HISTORY_SORTS,
    VEHICLE_KEYS,
    AnalyticsFilter,
    decode_history_cursor,
    encode_history_cursor,
    envelope,
    export_row,
    metadata_envelope,
    serialize_history,
    vehicle_composition,
)
from app.core.config import settings
from app.core.errors import InvalidInput, TooLarge
from app.emissions.domain.fact_serializer import UNITS, serialize_fact, utc
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.live.repository import reader as live_store
from app.live.repository.reader import LiveStore
from app.segments.domain import SEGMENT_ID

logger = logging.getLogger(__name__)

_DELETE_MAX = 100_000
_EXPORT_MAX = 100_000


async def resolve_filters(
    db: AsyncSession,
    start: datetime | None,
    end: datetime | None,
    quality_status: str | None,
    source_mode: str,
    newest: bool,
) -> AnalyticsFilter:
    """Without dates, ``newest`` covers everything stored for that source."""
    automatic = newest and start is None and end is None
    if automatic:
        start, end = await repository.period_bounds(db, source_mode)
    end = end or datetime.now(UTC)
    try:
        return AnalyticsFilter(
            start or end - timedelta(hours=24),
            end,
            SEGMENT_ID,
            quality_status,
            source_mode,
            newest=automatic,
        )
    except ValueError as exc:
        raise InvalidInput(str(exc)) from exc


async def latest(db: AsyncSession, filters: AnalyticsFilter) -> dict:
    now = datetime.now(UTC)
    rows = await repository.latest_facts(db, filters)
    segments = [
        serialize_fact(row, now, settings.fact_stale_after_seconds) for row in rows
    ]
    # Bounded by active segments, never historical sample count. Compute the
    # spatial rollup here so React only displays backend rates.
    totals = {
        p.lower(): (
            sum(s["emissions_kg_h"][p.lower()] for s in segments)
            if segments
            and all(s["emissions_kg_h"][p.lower()] is not None for s in segments)
            else None
        )
        for p in POLLUTANTS
    }
    oldest = min((s["observed_at"] for s in segments), default=None)
    return {
        "timestamp": now,
        "segments": segments,
        "units": UNITS,
        "summary": {
            "emissions_kg_h": totals,
            "segment_count": len(segments),
            "estimated_segment_count": sum(
                s["quality_status"] == "estimated" for s in segments
            ),
            "freshness_seconds": max(
                (s["freshness_seconds"] for s in segments), default=None
            ),
            "stale_after_seconds": min(
                (s["stale_after_seconds"] for s in segments), default=180
            ),
            "observed_at": oldest,
            "processed_at": max((s["processed_at"] for s in segments), default=None),
            "source_mode": "LIVE"
            if segments and all(s["source_mode"] == "LIVE" for s in segments)
            else "HISTORICAL",
        },
    }


async def trend(db: AsyncSession, filters: AnalyticsFilter, bucket: str | None) -> dict:
    name, seconds = _bucket(filters, bucket)
    rows = await repository.trend(db, filters, seconds)
    return {
        **envelope(filters),
        "bucket": name,
        "data": [dict(row) for row in rows],
    }


async def composition(db: AsyncSession, filters: AnalyticsFilter) -> dict:
    row = await repository.composition(db, filters)
    return {
        **envelope(filters),
        "sample_count": row["sample_count"] or 0,
        "estimated_sample_count": row["estimated_sample_count"] or 0,
        "data": [
            {"pollutant": p, "key": p.lower(), "kg_h": row[p]} for p in POLLUTANTS
        ],
    }


async def vehicles(
    db: AsyncSession, filters: AnalyticsFilter, bucket: str | None
) -> dict:
    name, seconds = _bucket(filters, bucket)
    totals, series = await repository.vehicle_totals_and_series(db, filters, seconds)
    volume = {key: totals[f"{key}_veh_h"] for key in VEHICLE_KEYS}
    vkt = {key: totals[f"{key}_vkt"] for key in VEHICLE_KEYS}
    present = any(value is not None for value in volume.values())
    vkt_present = any(value is not None for value in vkt.values())
    total_vehicles = (
        sum(value for value in volume.values() if value is not None)
        if present
        else None
    )
    segment_name = (
        totals["segment_name"] or SEGMENT_ID if totals["sample_count"] else None
    )
    # One monitored segment: `ranking` stays for the current client but is a single row.
    ranking = (
        [
            {
                "rank": 1,
                "segment_id": SEGMENT_ID,
                "segment_name": segment_name,
                "corridor_name": segment_name,
                **volume,
                "total_veh_h": total_vehicles,
                "sample_count": totals["sample_count"],
                "estimated_sample_count": totals["estimated_sample_count"] or 0,
            }
        ]
        if segment_name
        else []
    )
    return {
        **envelope(filters),
        "bucket": name,
        "units": {"volume_per_hour": "vehicles/hour", "vkt_km_h": "km/hour"},
        "totals": volume,
        "total_vehicles_per_hour": total_vehicles,
        "vkt": vkt,
        "total_vkt_km_h": sum(value for value in vkt.values() if value is not None)
        if vkt_present
        else None,
        "composition": vehicle_composition(volume),
        "ranking": ranking,
        "series": series,
        "sample_count": totals["sample_count"] or 0,
        "estimated_sample_count": totals["estimated_sample_count"] or 0,
    }


async def history_cursor(
    db: AsyncSession,
    *,
    start: datetime | None,
    end: datetime | None,
    quality_status: str | None,
    source_mode: str,
    cursor: str | None,
    page_size: int,
    sort: str,
    order: str,
) -> dict:
    if sort != "period_start":
        raise InvalidInput("Cursor pagination only supports sort=period_start")
    try:
        start_utc = utc(start) if start is not None else None
        end_utc = utc(end) if end is not None else None
        if start_utc is not None and end_utc is not None and start_utc >= end_utc:
            raise ValueError("from must be earlier than to")
        cursor_utc = decode_history_cursor(cursor) if cursor is not None else None
    except ValueError as exc:
        raise InvalidInput(str(exc)) from exc

    now = datetime.now(UTC)
    rows, has_more = await repository.history_cursor(
        db,
        source_mode=source_mode,
        quality_status=quality_status,
        segment_id=SEGMENT_ID,
        start=start_utc,
        end=end_utc,
        cursor=cursor_utc,
        order=order,
        page_size=page_size,
    )
    return {
        **metadata_envelope(
            start=start_utc,
            end=end_utc,
            segment_id=SEGMENT_ID,
            quality_status=quality_status,
            source_mode=source_mode,
        ),
        "page_size": page_size,
        "sort": sort,
        "order": order,
        "next_cursor": encode_history_cursor(rows[-1]["period_start"])
        if has_more
        else None,
        "has_more": has_more,
        "data": [
            serialize_history(row, now, settings.fact_stale_after_seconds)
            for row in rows
        ],
    }


async def history(
    db: AsyncSession,
    filters: AnalyticsFilter,
    page: int,
    page_size: int,
    sort: str,
    order: str,
) -> dict:
    _check_sort(sort)
    now = datetime.now(UTC)
    rows, total = await repository.history_page(
        db, filters, sort, order, page, page_size
    )
    return {
        **envelope(filters),
        "page": page,
        "page_size": page_size,
        "total": total,
        "sort": sort,
        "order": order,
        "data": [
            serialize_history(row, now, settings.fact_stale_after_seconds)
            for row in rows
        ],
    }


async def delete_history(
    db: AsyncSession,
    live: LiveStore,
    filters: AnalyticsFilter,
    page: int,
    page_size: int,
    sort: str,
    order: str,
    scope: str,
    dry_run: bool,
) -> dict:
    _check_sort(sort)
    # `beyond` keeps pages 1..N and deletes from page N+1; `page` deletes page N only.
    offset = page * page_size if scope == "beyond" else (page - 1) * page_size
    if dry_run:
        total = await repository.count_history(db, filters)
        matched = (
            max(0, total - offset)
            if scope == "beyond"
            else max(0, min(page_size, total - offset))
        )
        return {
            "matched": matched,
            "truncated": scope == "beyond" and matched > _DELETE_MAX,
        }

    rows = await repository.history_ids(
        db,
        filters,
        sort,
        order,
        offset,
        limit=_DELETE_MAX + 1 if scope == "beyond" else page_size,
    )
    truncated = len(rows) > _DELETE_MAX
    rows = rows[:_DELETE_MAX]
    deleted = await repository.delete_facts(db, [row[0] for row in rows])
    try:
        # Best-effort eviction so the map cannot keep showing deleted rows.
        await live_store.delete_segment_states(live, {row[1] for row in rows})
    except Exception:
        logger.warning("emission_history_redis_eviction_failed", exc_info=True)
    return {"deleted": deleted, "truncated": truncated}


async def export(
    db: AsyncSession, filters: AnalyticsFilter, format: str
) -> SpooledTemporaryFile[str]:
    """The caller closes the returned file."""
    # Spool while the request's DB dependency is open: it is closed before the
    # response streams, which must not close our cursor.
    output = SpooledTemporaryFile(  # noqa: SIM115
        max_size=1024 * 1024, mode="w+", encoding="utf-8", newline=""
    )
    try:
        if format == "csv":
            await _write_csv(db, output, filters)
        else:
            await _write_json(db, output, filters)
        output.seek(0)
    except BaseException:
        output.close()
        raise
    return output


async def _write_csv(
    db: AsyncSession, output: SpooledTemporaryFile[str], filters: AnalyticsFilter
) -> None:
    output.write("\ufeff")
    writer = csv.DictWriter(output, fieldnames=EXPORT_FIELDS)
    writer.writeheader()
    now = datetime.now(UTC)
    written = 0
    async for row in repository.stream_history(db, filters):
        written += 1
        if written > _EXPORT_MAX:
            raise TooLarge(
                "Export exceeds 100000 records; narrow the date range or segment filter"
            )
        writer.writerow(
            export_row(serialize_fact(row, now, settings.fact_stale_after_seconds))
        )


async def _write_json(
    db: AsyncSession, output: SpooledTemporaryFile[str], filters: AnalyticsFilter
) -> None:
    output.write(
        '{"metadata":' + json.dumps(envelope(filters), default=str) + ',"data":['
    )
    now = datetime.now(UTC)
    separator = ""
    written = 0
    async for row in repository.stream_history(db, filters):
        written += 1
        if written > _EXPORT_MAX:
            raise TooLarge(
                "Export exceeds 100000 records; narrow the date range or segment filter"
            )
        fact = serialize_fact(row, now, settings.fact_stale_after_seconds)
        output.write(separator + json.dumps(fact, ensure_ascii=False))
        separator = ","
    output.write("]}")


def _bucket(filters: AnalyticsFilter, requested: str | None) -> tuple[str, int]:
    try:
        return filters.bucket(requested)
    except ValueError as exc:
        raise InvalidInput(str(exc)) from exc


def _check_sort(sort: str) -> None:
    if sort not in HISTORY_SORTS:
        raise InvalidInput("sort must be one of: " + ", ".join(HISTORY_SORTS))
