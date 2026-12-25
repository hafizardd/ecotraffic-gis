"""Filters, buckets and records shared by the analytics charts, table and exports."""

import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from math import ceil

from app.emissions.domain.fact_serializer import UNITS, serialize_fact, utc
from app.emissions.domain.gwp import DERIVED_EMISSIONS
from app.emissions.domain.tier2_factors import POLLUTANTS, VEHICLE_CATEGORIES

VEHICLE_KEYS = tuple(VEHICLE_CATEGORIES)
BUCKETS = {"1m": 60, "5m": 300, "10m": 600, "15m": 900, "30m": 1800, "1h": 3600}
HISTORY_SORTS = {
    "period_start": "period_start",
    "segment_name": "segment_name",
    "corridor_name": "corridor_name",
    "source_mode": "source_mode",
}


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


def encode_history_cursor(period_start: datetime) -> str:
    """Opaque UTC cursor preserving PostgreSQL microsecond precision."""
    return utc(period_start).isoformat().replace("+00:00", "Z")


def decode_history_cursor(raw: str) -> datetime:
    """Parse an ISO-8601 cursor timestamp with timezone into UTC."""
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise ValueError("cursor must be a valid ISO-8601 timestamp") from exc
    return utc(parsed)


def envelope(filters: AnalyticsFilter):
    return metadata_envelope(
        start=filters.start,
        end=filters.end,
        segment_id=filters.segment_id,
        quality_status=filters.quality_status,
        source_mode=filters.source_mode,
    )


def metadata_envelope(
    *,
    start: datetime | None,
    end: datetime | None,
    segment_id: str | None,
    quality_status: str | None,
    source_mode: str | None,
):
    return {
        "from": start,
        "to": end,
        "segment_id": segment_id,
        "corridor_id": None,
        "search": None,
        "quality_status": quality_status,
        "source_mode": source_mode,
        "units": UNITS,
        "aggregation": "mean_per_segment_then_sum_independent_segments",
        # SNAPSHOT_REAL and the precomputed REPLAY dataset are real/derived data.
        "excluded_source_modes": ["SYNTHETIC"],
    }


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


def serialize_history(row, now: datetime, stale_after_seconds: int) -> dict:
    """Curated, user-facing history record. Raw provenance sits under `detail`."""
    fact = serialize_fact(row, now, stale_after_seconds)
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
    *[f"{p.lower()}_kg_h" for p in DERIVED_EMISSIONS],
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


def export_row(record: dict) -> dict:
    volume, vkt = record["volume_per_hour"] or {}, record["vkt_km_h"] or {}
    values = {
        **{key: record.get(key) for key in EXPORT_FIELDS},
        **{f"{p}_kg_h": value for p, value in record["emissions_kg_h"].items()},
        **{f"{c}_vehicles_h": volume.get(c) for c in VEHICLE_CATEGORIES},
        **{f"{c}_vkt_km_h": vkt.get(c) for c in VEHICLE_CATEGORIES},
    }
    return {key: _export_cell(value) for key, value in values.items()}


def _export_cell(value):
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    # A leading formula character would run as code in a spreadsheet.
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value
