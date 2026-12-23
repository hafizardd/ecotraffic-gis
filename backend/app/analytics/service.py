import csv
import json
import logging
from datetime import UTC, datetime, timedelta
from tempfile import SpooledTemporaryFile

from app.analytics.domain import (
    EXPORT_FIELDS,
    HISTORY_SORTS,
    VEHICLE_KEYS,
    AnalyticsFilter,
    envelope,
    export_row,
    serialize_history,
    vehicle_composition,
)
from app.analytics.repository import AnalyticsRepository
from app.core.config import settings
from app.core.errors import InvalidInput, TooLarge
from app.emissions.domain.fact_serializer import UNITS, serialize_fact
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.live.repository.reader import LiveRepository
from app.segments.domain import SEGMENT_ID

logger = logging.getLogger(__name__)

_DELETE_MAX = 100_000
_EXPORT_MAX = 100_000


class AnalyticsService:
    def __init__(self, repository: AnalyticsRepository, live: LiveRepository) -> None:
        self.repository = repository
        self.live = live

    async def resolve_filters(
        self,
        start: datetime | None,
        end: datetime | None,
        quality_status: str | None,
        source_mode: str,
        newest: bool,
    ) -> AnalyticsFilter:
        """Without dates, ``newest`` covers everything stored for that source."""
        automatic = newest and start is None and end is None
        if automatic:
            start, end = await self.repository.period_bounds(source_mode)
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

    async def latest(self, filters: AnalyticsFilter) -> dict:
        now = datetime.now(UTC)
        rows = await self.repository.latest_facts(filters)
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
                "processed_at": max(
                    (s["processed_at"] for s in segments), default=None
                ),
                "source_mode": "LIVE"
                if segments and all(s["source_mode"] == "LIVE" for s in segments)
                else "HISTORICAL",
            },
        }

    async def trend(self, filters: AnalyticsFilter, bucket: str | None) -> dict:
        name, seconds = _bucket(filters, bucket)
        rows = await self.repository.trend(filters, seconds)
        return {
            **envelope(filters),
            "bucket": name,
            "data": [dict(row) for row in rows],
        }

    async def composition(self, filters: AnalyticsFilter) -> dict:
        row = await self.repository.composition(filters)
        return {
            **envelope(filters),
            "sample_count": row["sample_count"] or 0,
            "estimated_sample_count": row["estimated_sample_count"] or 0,
            "data": [
                {"pollutant": p, "key": p.lower(), "kg_h": row[p]} for p in POLLUTANTS
            ],
        }

    async def vehicles(self, filters: AnalyticsFilter, bucket: str | None) -> dict:
        name, seconds = _bucket(filters, bucket)
        totals = await self.repository.vehicle_totals(filters)
        series = await self.repository.vehicle_series(filters, seconds)
        volume = {key: totals[f"{key}_veh_h"] for key in VEHICLE_KEYS}
        vkt = {key: totals[f"{key}_vkt"] for key in VEHICLE_KEYS}
        present = any(value is not None for value in volume.values())
        vkt_present = any(value is not None for value in vkt.values())
        total_vehicles = (
            sum(value for value in volume.values() if value is not None)
            if present
            else None
        )
        # One monitored segment: `ranking` stays for the current client but is a single row.
        ranking: list[dict] = []
        if totals["sample_count"]:
            segment_name = await self.repository.segment_name() or SEGMENT_ID
            ranking.append(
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
            "series": [dict(row) for row in series],
            "sample_count": totals["sample_count"] or 0,
            "estimated_sample_count": totals["estimated_sample_count"] or 0,
        }

    async def history(
        self, filters: AnalyticsFilter, page: int, page_size: int, sort: str, order: str
    ) -> dict:
        _check_sort(sort)
        rows = await self.repository.history_page(filters, sort, order, page, page_size)
        return {
            **envelope(filters),
            "page": page,
            "page_size": page_size,
            "total": await self.repository.count_history(filters),
            "sort": sort,
            "order": order,
            "data": [
                serialize_history(
                    row, datetime.now(UTC), settings.fact_stale_after_seconds
                )
                for row in rows
            ],
        }

    async def delete_history(
        self,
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
        total = await self.repository.count_history(filters)
        offset = page * page_size if scope == "beyond" else (page - 1) * page_size
        matched = (
            max(0, total - offset)
            if scope == "beyond"
            else max(0, min(page_size, total - offset))
        )
        if dry_run:
            return {
                "matched": matched,
                "truncated": scope == "beyond" and matched > _DELETE_MAX,
            }

        rows = await self.repository.history_ids(
            filters,
            sort,
            order,
            offset,
            limit=_DELETE_MAX + 1 if scope == "beyond" else page_size,
        )
        truncated = len(rows) > _DELETE_MAX
        rows = rows[:_DELETE_MAX]
        deleted = await self.repository.delete([row[0] for row in rows])
        try:
            # Best-effort eviction so the map cannot keep showing deleted rows.
            await self.live.delete_segment_states({row[1] for row in rows})
        except Exception:
            logger.warning("emission_history_redis_eviction_failed", exc_info=True)
        return {"deleted": deleted, "truncated": truncated}

    async def export(
        self, filters: AnalyticsFilter, format: str
    ) -> SpooledTemporaryFile[str]:
        """The caller closes the returned file."""
        # Spool while the request's DB dependency is open: it is closed before the
        # response streams, which must not close our cursor.
        output = SpooledTemporaryFile(  # noqa: SIM115
            max_size=1024 * 1024, mode="w+", encoding="utf-8", newline=""
        )
        try:
            if await self.repository.count_history(filters) > _EXPORT_MAX:
                raise TooLarge(
                    "Export exceeds 100000 records; narrow the date range or segment filter"
                )
            if format == "csv":
                await self._write_csv(output, filters)
            else:
                await self._write_json(output, filters)
            output.seek(0)
        except BaseException:
            output.close()
            raise
        return output

    async def _write_csv(
        self, output: SpooledTemporaryFile[str], filters: AnalyticsFilter
    ) -> None:
        output.write("\ufeff")
        writer = csv.DictWriter(output, fieldnames=EXPORT_FIELDS)
        writer.writeheader()
        async for row in self.repository.stream_history(filters):
            writer.writerow(
                export_row(
                    serialize_fact(
                        row, datetime.now(UTC), settings.fact_stale_after_seconds
                    )
                )
            )

    async def _write_json(
        self, output: SpooledTemporaryFile[str], filters: AnalyticsFilter
    ) -> None:
        output.write(
            '{"metadata":' + json.dumps(envelope(filters), default=str) + ',"data":['
        )
        separator = ""
        async for row in self.repository.stream_history(filters):
            fact = serialize_fact(
                row, datetime.now(UTC), settings.fact_stale_after_seconds
            )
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
