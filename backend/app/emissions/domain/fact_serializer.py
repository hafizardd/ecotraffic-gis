"""One serializer for REST, exports, Redis and WebSocket segment facts."""

from datetime import UTC, datetime

from app.core.config import settings
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission

UNITS = {
    "emissions": "kg/hour",
    "volume_per_hour": "vehicles/hour",
    "vkt_km_h": "km/hour",
}


def utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Datetime must include a timezone")
    return value.astimezone(UTC)


def serialize_fact(row, now: datetime | None = None) -> dict:
    """One serializer for REST, exports, Redis and WebSocket segment facts."""
    now = now or datetime.now(UTC)
    metadata = row["ahp_metadata"] or {}
    calc_meta = metadata.get("calculation_metadata") or {}
    observed = metadata.get("observed_at") or row["period_end"]
    if isinstance(observed, str):
        observed = datetime.fromisoformat(observed)
    age = max(0, (now - utc(observed)).total_seconds())
    estimated = row["vehicle_count_semantics"] == "snapshot_occupancy"
    stale_after = max(
        settings.DATA_AGING_THRESHOLD_SECONDS,
        settings.SEGMENT_OBSERVATION_WINDOW_SECONDS * 3,
    )
    totals = row["pollutant_totals_g_h"] or {}

    def iso(value):
        return value.isoformat() if isinstance(value, datetime) else value

    return {
        "id": str(row["id"]),
        "segment_id": row["segment_id"],
        "segment_name": row["segment_name"],
        "corridor_id": row["corridor_id"],
        "corridor_name": row["corridor_name"],
        "period_start": iso(row["period_start"]),
        "period_end": iso(row["period_end"]),
        "observed_at": iso(observed),
        "processed_at": iso(row["calculated_at"]),
        "calculation_version": row["calculation_version"],
        "source_mode": row["source_mode"],
        "vehicle_count_semantics": row["vehicle_count_semantics"],
        "calculation_mode": metadata.get("calculation_mode")
        or ("live_occupancy_estimate" if estimated else "flow_based_segment"),
        "quality_status": "estimated" if estimated else "observed",
        "freshness_seconds": age,
        "stale_after_seconds": stale_after,
        "freshness_status": "fresh" if age <= stale_after else "stale",
        "emissions_kg_h": {
            p.lower(): float(totals[p]) / 1000 if p in totals else None
            for p in POLLUTANTS
        },
        "volume_per_hour": row["volume_per_hour"],
        "vkt_km_h": row["vkt_km_h"],
        "raw_counts": row["raw_counts"],
        "source_cameras": row["source_cameras"],
        "source_streams": row["source_streams"],
        "source_observation_count": row["source_observation_count"],
        "observation_duration_seconds": row["observation_duration_seconds"],
        "aggregation_policy": row["aggregation_policy"],
        "category_pollutant_breakdown_g_h": row["category_pollutant_breakdown_g_h"],
        "is_interpolated": bool(calc_meta.get("is_interpolated")),
        "interpolation_method": calc_meta.get("interpolation_method"),
        "calculation_metadata": calc_meta,
        "units": UNITS,
    }


def serialize_model(segment, emission):
    spatial = segment.spatial_metadata or {}
    metadata = emission.ahp_metadata or {}
    row = {
        column.name: getattr(emission, column.name)
        for column in SegmentEmission.__table__.columns
    }
    row.update(
        segment_id=segment.road_segment_id,
        segment_name=segment.name,
        corridor_id=spatial.get("corridor_id") or segment.road_segment_id,
        corridor_name=spatial.get("corridor_name") or segment.name,
        source_mode=metadata.get("source_mode")
        or (
            "SYNTHETIC"
            if metadata.get("data_source") == "HISTORICAL"
            else metadata.get("data_source")
        )
        or "HISTORICAL",
    )
    return serialize_fact(row)
