"""Live camera state, HLS part metadata, and freshness without I/O."""

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import Enum
from typing import Any

from app.emissions.domain.camera_aggregation import (
    EMISSION_RATE_FIELDS,
    VEHICLE_TYPES,
    AggregatedEmission,
)
from app.emissions.domain.gwp import calculate_co2eq

_SAFE_HLS_PART_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


@dataclass(frozen=True, slots=True)
class HlsPartMeta:
    """Metadata for one published lossless video part and its box timeline."""

    part_id: str
    seq: int
    duration: float
    pts_start: float
    filmed_at: float
    discontinuity: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "part_id": self.part_id,
            "seq": self.seq,
            "duration": round(self.duration, 4),
            "pts_start": round(self.pts_start, 6),
            "filmed_at": round(self.filmed_at, 3),
            "discontinuity": self.discontinuity,
        }

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "HlsPartMeta":
        return cls(
            part_id=str(payload["part_id"]),
            seq=int(payload["seq"]),
            duration=float(payload["duration"]),
            pts_start=float(payload["pts_start"]),
            filmed_at=float(payload["filmed_at"]),
            discontinuity=bool(payload.get("discontinuity", False)),
        )


def safe_hls_part_id(part_id: str) -> str | None:
    """Validate a part identifier before looking up cached bytes (path guard)."""
    if not part_id or not _SAFE_HLS_PART_ID.match(part_id):
        return None
    return part_id


def iso_utc_ms(epoch_seconds: float) -> str:
    """Format a UTC Unix timestamp with millisecond precision for HLS tags."""
    dt = datetime.fromtimestamp(epoch_seconds, tz=UTC)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def render_hls_playlist(
    parts: Sequence[HlsPartMeta],
    *,
    discontinuity_sequence: int = 0,
    target_duration_min: int = 2,
) -> str:
    """Render an RFC 8216 HLS v3 live media playlist with relative part URIs."""
    if not parts:
        raise ValueError("cannot render HLS playlist with no parts")
    max_duration = max(part.duration for part in parts)
    target_duration = max(target_duration_min, math.ceil(max_duration))
    lines = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        f"#EXT-X-TARGETDURATION:{target_duration}",
        f"#EXT-X-MEDIA-SEQUENCE:{parts[0].seq}",
    ]
    if discontinuity_sequence > 0:
        lines.append(f"#EXT-X-DISCONTINUITY-SEQUENCE:{discontinuity_sequence}")
    for index, part in enumerate(parts):
        if part.discontinuity and index > 0:
            lines.append("#EXT-X-DISCONTINUITY")
        lines.append(f"#EXT-X-PROGRAM-DATE-TIME:{iso_utc_ms(part.filmed_at)}")
        lines.append(f"#EXTINF:{part.duration:.3f},")
        lines.append(f"parts/{part.part_id}.ts")
    return "\n".join(lines) + "\n"


def build_hls_boxes_payload(
    *,
    camera_id: str,
    meta: HlsPartMeta,
    width: int,
    height: int,
    roi: list[tuple[float, float]] | None,
    frames: list[dict[str, Any]],
) -> dict[str, Any]:
    """Build the JSON box timeline published alongside a video part."""
    return {
        "part_id": meta.part_id,
        "seq": meta.seq,
        "camera_id": camera_id,
        "pts_start": round(meta.pts_start, 6),
        "duration": round(meta.duration, 4),
        "filmed_at": round(meta.filmed_at, 3),
        "discontinuity": meta.discontinuity,
        "width": width,
        "height": height,
        "roi": [[round(x, 4), round(y, 4)] for x, y in roi] if roi else None,
        "frames": frames,
    }


class FreshnessStatus(str, Enum):
    FRESH = "fresh"
    AGING = "aging"
    STALE = "stale"
    UNKNOWN = "unknown"


@dataclass(frozen=True, slots=True)
class FreshnessPolicy:
    fresh_threshold_seconds: int
    aging_threshold_seconds: int

    def __post_init__(self) -> None:
        if self.fresh_threshold_seconds < 0:
            raise ValueError("fresh_threshold_seconds must not be negative")
        if self.aging_threshold_seconds < self.fresh_threshold_seconds:
            raise ValueError(
                "aging_threshold_seconds must be at least fresh_threshold_seconds"
            )

    @classmethod
    def from_settings(cls, settings: Any) -> "FreshnessPolicy":
        return cls(
            fresh_threshold_seconds=settings.DATA_FRESH_THRESHOLD_SECONDS,
            aging_threshold_seconds=settings.DATA_AGING_THRESHOLD_SECONDS,
        )


@dataclass(frozen=True, slots=True)
class Freshness:
    status: FreshnessStatus
    age_seconds: int | None

    def to_payload(self) -> dict[str, str | int | None]:
        return {
            "freshness_status": self.status.value,
            "data_age_seconds": self.age_seconds,
        }


def classify_freshness(
    observed_at: datetime | None,
    *,
    now: datetime,
    policy: FreshnessPolicy,
) -> Freshness:
    if observed_at is None:
        return Freshness(FreshnessStatus.UNKNOWN, None)
    if observed_at.tzinfo is None or observed_at.utcoffset() is None:
        raise ValueError("observed_at must be timezone-aware")
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")

    age_seconds = max(0, int((now - observed_at).total_seconds()))
    if age_seconds <= policy.fresh_threshold_seconds:
        status = FreshnessStatus.FRESH
    elif age_seconds <= policy.aging_threshold_seconds:
        status = FreshnessStatus.AGING
    else:
        status = FreshnessStatus.STALE
    return Freshness(status, age_seconds)


def add_freshness(
    payload: dict[str, Any],
    *,
    observed_at: datetime | None,
    now: datetime,
    policy: FreshnessPolicy,
) -> dict[str, Any]:
    return {
        **payload,
        **classify_freshness(observed_at, now=now, policy=policy).to_payload(),
    }


def parse_observed_at(value: str | None) -> datetime | None:
    if value is None:
        return None
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("observed timestamp must be timezone-aware")
    return parsed.astimezone(UTC)


def camera_state(emission: AggregatedEmission, now: datetime) -> dict[str, Any]:
    aggregate = emission.to_payload()
    vehicle_count = aggregate["vehicle_count"]
    emission_values = aggregate["emission"]
    last_captured_at = aggregate["last_captured_at"]
    co2eq_g_min = calculate_co2eq(
        emission_values.get("total_co2_g_per_min"),
        emission_values.get("total_ch4_g_per_min"),
        emission_values.get("total_n2o_g_per_min"),
    )
    co2eq_kg_hr = calculate_co2eq(
        emission_values.get("total_co2_kg_per_hr"),
        emission_values.get("total_ch4_kg_per_hr"),
        emission_values.get("total_n2o_kg_per_hr"),
    )
    return {
        "camera_id": emission.camera_id,
        "camera_database_id": emission.camera_database_id,
        "timestamp": last_captured_at,
        "captured_at": last_captured_at,
        "updated_at": now.isoformat(),
        "period_start": aggregate["period_start"],
        "period_end": aggregate["period_end"],
        "sample_count": aggregate["sample_count"],
        "aggregation_method": aggregate["aggregation_method"],
        "calculation_mode": "live_occupancy_estimate",
        "vehicle_count_semantics": aggregate["vehicle_count_semantics"],
        **{vehicle_type: vehicle_count[vehicle_type] for vehicle_type in VEHICLE_TYPES},
        **{field: emission_values[field] for field in EMISSION_RATE_FIELDS},
        "total_co2eq_g_per_min": round(co2eq_g_min, 2)
        if co2eq_g_min is not None
        else None,
        "total_co2eq_kg_per_hr": round(co2eq_kg_hr, 4)
        if co2eq_kg_hr is not None
        else None,
        "frame_acquisition_latency_s": aggregate["mean_frame_acquisition_latency_s"],
        "queue_wait_s": aggregate["mean_queue_wait_s"],
        "inference_latency_s": aggregate["mean_inference_latency_s"],
        "cycle_duration_s": aggregate["mean_cycle_duration_s"],
    }
