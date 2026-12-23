"""Analytics over versioned SegmentEmission facts; all rate aggregation is SQL.

The system monitors one camera and one road segment, so every query is scoped to
that segment. Temporal samples are averaged per segment; no camera estimates or
synthetic backfills are silently mixed into observed segment analytics.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import Float, cast, func, select

from app.emissions.domain.fact_serializer import serialize_fact, utc
from app.emissions.domain.tier2_factors import POLLUTANTS, VEHICLE_CATEGORIES
from app.emissions.model import SegmentEmission
from app.emissions.repository import rate, source_mode_expression
from app.segments.model import RoadSegment

BUCKETS = {"1m": 60, "5m": 300, "10m": 600, "15m": 900, "30m": 1800, "1h": 3600}


@dataclass(frozen=True)
class AnalyticsFilter:
    start: datetime
    end: datetime
    segment_id: str | None = None
    quality_status: str | None = None
    source_mode: str | None = None
    newest: bool = False

    def __post_init__(self):
        object.__setattr__(self, "start", utc(self.start))
        object.__setattr__(self, "end", utc(self.end))
        if self.start >= self.end:
            raise ValueError("from must be earlier than to")
        if not self.newest and self.end - self.start > timedelta(days=31):
            raise ValueError("Maximum date range is 31 days")

    def bucket(self, requested: str | None = None) -> tuple[str, int]:
        hours = (self.end - self.start).total_seconds() / 3600
        if self.newest and requested is None and hours > 2000:
            from math import ceil

            width = ceil(hours / 2000)
            return f"{width}h", width * 3600
        name = requested or (
            "1m"
            if hours <= 1
            else "5m"
            if hours <= 3
            else "15m"
            if hours <= 12
            else "1h"
        )
        if name not in BUCKETS:
            raise ValueError("bucket must be one of: " + ", ".join(BUCKETS))
        if (self.end - self.start).total_seconds() / BUCKETS[name] > 2000:
            raise ValueError("Too many time buckets; choose a larger bucket")
        return name, BUCKETS[name]


def source_scope(mode):
    """Source provenance is independent from observation quality and date."""
    from app.cameras.model import Camera
    from app.segments.model import CameraRoadSegment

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
        from app.cameras.model import Camera
        from app.segments.model import CameraRoadSegment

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


VEHICLE_KEYS = tuple(VEHICLE_CATEGORIES)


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


def vehicle_composition(totals: dict) -> list[dict]:
    """Composition share per vehicle type from backend-computed totals."""
    values = {key: totals.get(key) for key in VEHICLE_KEYS}
    total = sum(value for value in values.values() if value is not None)
    return [
        {
            "key": key,
            "vehicles_per_hour": values[key],
            "share": (values[key] / total)
            if (total and values[key] is not None)
            else None,
        }
        for key in VEHICLE_KEYS
    ]


HISTORY_SORTS = {
    "period_start": "period_start",
    "segment_name": "segment_name",
    "corridor_name": "corridor_name",
    "source_mode": "source_mode",
}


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


def serialize_history(row, now: datetime | None = None) -> dict:
    """Curated, user-facing history record. Raw provenance sits under `detail`."""
    fact = serialize_fact(row, now)
    emissions = fact["emissions_kg_h"]
    total_emissions = (
        sum(emissions[p.lower()] for p in POLLUTANTS)
        if all(emissions[p.lower()] is not None for p in POLLUTANTS)
        else None
    )
    volume = fact["volume_per_hour"]
    return {
        "id": fact["id"],
        "period_start": fact["period_start"],
        "period_end": fact["period_end"],
        "observed_at": fact["observed_at"],
        "processed_at": fact["processed_at"],
        "segment_id": fact["segment_id"],
        "segment_name": fact["segment_name"],
        "corridor_id": fact["corridor_id"],
        "corridor_name": fact["corridor_name"],
        "source_mode": fact["source_mode"],
        "quality_status": fact["quality_status"],
        "freshness_status": fact["freshness_status"],
        "vehicle_count_semantics": fact["vehicle_count_semantics"],
        "is_interpolated": fact["is_interpolated"],
        "interpolation_method": fact["interpolation_method"],
        "emissions_kg_h": emissions,
        "total_emissions_kg_h": total_emissions,
        "volume_per_hour": volume,
        "total_vehicles_per_hour": sum(volume.values()) if volume else None,
        "units": fact["units"],
        "detail": {
            "calculation_version": fact["calculation_version"],
            "calculation_mode": fact["calculation_mode"],
            "vkt_km_h": fact["vkt_km_h"],
            "source_cameras": fact["source_cameras"],
            "source_streams": fact["source_streams"],
            "source_observation_count": fact["source_observation_count"],
            "observation_duration_seconds": fact["observation_duration_seconds"],
        },
    }


EXPORT_FIELDS = [
    "segment_id",
    "segment_name",
    "corridor_id",
    "corridor_name",
    "period_start",
    "period_end",
    "source_mode",
    "vehicle_count_semantics",
    "calculation_mode",
    "quality_status",
    "is_interpolated",
    "interpolation_method",
    *[f"{p.lower()}_kg_h" for p in POLLUTANTS],
    *[f"{c}_vehicles_h" for c in VEHICLE_CATEGORIES],
    *[f"{c}_vkt_km_h" for c in VEHICLE_CATEGORIES],
    "observed_at",
    "processed_at",
    "calculation_version",
    "source_cameras",
    "source_streams",
    "source_observation_count",
    "observation_duration_seconds",
    "calculation_metadata",
]


def export_row(record: dict):
    import json

    values = {key: record.get(key) for key in EXPORT_FIELDS}
    values.update({f"{p}_kg_h": v for p, v in record["emissions_kg_h"].items()})
    for category in VEHICLE_CATEGORIES:
        values[f"{category}_vehicles_h"] = (record["volume_per_hour"] or {}).get(
            category
        )
        values[f"{category}_vkt_km_h"] = (record["vkt_km_h"] or {}).get(category)
    for key, value in values.items():
        if isinstance(value, (dict, list)):
            values[key] = json.dumps(value, ensure_ascii=False)
        elif isinstance(value, str) and value.startswith(
            ("=", "+", "-", "@", "\t", "\r")
        ):
            values[key] = "'" + value
    return values
