"""Shape database rows and live state into the evidence Bang Jo narrates.

Missing pieces stay ``None`` - nothing is fabricated.
"""

import hashlib
import json
from collections.abc import Collection, Iterable, Mapping
from datetime import UTC, datetime, timedelta, timezone
from functools import reduce
from operator import add

from app.analytics.domain import VEHICLE_KEYS
from app.cameras.model import Camera
from app.emissions.domain.display_fact import OBSERVED, DisplayFact
from app.emissions.domain.gwp import calculate_co2eq
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments.model import RoadSegment

WIB = timezone(timedelta(hours=7))


def iso_wib(value: datetime | str | None) -> str | None:
    """Format a timestamp (datetime or ISO string) in WIB (UTC+7)."""
    if value is None:
        return None
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError:
            return None
    elif isinstance(value, datetime):
        dt = value
    else:
        return None
    if dt.tzinfo is None or dt.utcoffset() is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(WIB).isoformat()


def _emissions_kg_h(totals: dict | None) -> dict:
    values = {
        pollutant.lower(): (
            totals[pollutant] / 1000
            if totals and totals.get(pollutant) is not None
            else None
        )
        for pollutant in POLLUTANTS
    }
    values["co2eq"] = calculate_co2eq(values["co2"], values["ch4"], values["n2o"])
    return values


def hourly_point(emission: SegmentEmission | Mapping) -> dict:
    if isinstance(emission, Mapping):
        calc_meta = emission.get("calculation_metadata") or {}
        period_start = emission["period_start"]
        totals = emission["pollutant_totals_g_h"]
        volume = emission["volume_per_hour"]
    else:
        metadata = emission.ahp_metadata or {}
        calc_meta = metadata.get("calculation_metadata") or {}
        period_start = emission.period_start
        totals = emission.pollutant_totals_g_h
        volume = emission.volume_per_hour
    return {
        "hour": iso_wib(period_start),
        "emissions_kg_h": _emissions_kg_h(totals),
        "volume_per_hour": volume,
        "is_interpolated": bool(calc_meta.get("is_interpolated")),
        "interpolation_method": calc_meta.get("interpolation_method"),
    }


def camera_context(
    camera: Camera | None, now: datetime, policy: FreshnessPolicy
) -> dict | None:
    if camera is None:
        return None
    freshness = classify_freshness(camera.last_success_at, now=now, policy=policy)
    return {
        "camera_id": camera.camera_id,
        "name": camera.name,
        "status": camera.status,
        "is_active": camera.is_active,
        "last_success_at": iso_wib(camera.last_success_at),
        "last_error_at": iso_wib(camera.last_error_at),
        "freshness_status": freshness.status.value,
        "data_age_seconds": freshness.age_seconds,
    }


def history_summary(row: Mapping) -> dict | None:
    if not row["sample_count"]:
        return None
    avg_emissions = {
        pollutant.lower(): row[pollutant.lower()] for pollutant in POLLUTANTS
    }
    avg_emissions["co2eq"] = (
        row["co2eq"]
        if "co2eq" in row
        else calculate_co2eq(
            avg_emissions["co2"], avg_emissions["ch4"], avg_emissions["n2o"]
        )
    )
    return {
        "sample_count": row["sample_count"],
        "first_observed_at": iso_wib(row["first_observed_at"]),
        "last_observed_at": iso_wib(row["last_observed_at"]),
        "avg_volume_per_hour": {key: row[f"{key}_veh_h"] for key in VEHICLE_KEYS},
        "avg_vkt_km_h": {key: row[f"{key}_vkt"] for key in VEHICLE_KEYS},
        "avg_emissions_kg_h": avg_emissions,
    }


def live_now(state: dict | None) -> dict | None:
    """What the Live page shows right now: vehicles in the camera area and the
    instantaneous emission estimate."""
    if not state:
        return None
    instant = state.get("instant_emission") or {}
    instant_co2eq = None
    if isinstance(instant, dict):
        instant_co2eq = instant.get("total_co2eq_kg_per_hr")
        if instant_co2eq is None:
            derived = calculate_co2eq(
                instant.get("total_co2_kg_per_hr"),
                instant.get("total_ch4_kg_per_hr"),
                instant.get("total_n2o_kg_per_hr"),
            )
            instant_co2eq = round(derived, 4) if derived is not None else None
    return {
        "observed_at": iso_wib(state.get("captured_at") or state.get("timestamp")),
        "vehicles_in_view": state.get("occupancy"),
        "instant_co2_kg_h": instant.get("total_co2_kg_per_hr")
        if isinstance(instant, dict)
        else None,
        "instant_co2eq_kg_h": instant_co2eq,
        "catatan": "kendaraan yang sedang terlihat di area pantau kamera saat ini, bukan arus per jam",
    }


def midnight_wib(now: datetime) -> datetime:
    return now.astimezone(WIB).replace(hour=0, minute=0, second=0, microsecond=0)


def today_counts_from_hourly(rows: Collection[Mapping], now: datetime) -> dict | None:
    """Format SQL-aggregated WIB hourly crossing counts for Bang Jo context."""
    if not rows:
        return None
    totals = {key: 0 for key in VEHICLE_KEYS}
    per_hour: list[dict] = []
    duration_total = 0.0
    for row in rows:
        duration_total += float(row.get("duration_seconds") or 0.0)
        counts = {
            key: int(row.get(key) or 0)
            for key in VEHICLE_KEYS
            if int(row.get(key) or 0) > 0
        }
        for key, value in counts.items():
            totals[key] += value
        if counts:
            hour_value = row["hour_wib"]
            hour_label = (
                f"{hour_value.hour:02d}:00"
                if isinstance(hour_value, datetime)
                else str(hour_value)
            )
            per_hour.append(
                {"jam_wib": hour_label, "total": sum(counts.values()), **counts}
            )
    nonzero_totals = {key: value for key, value in totals.items() if value > 0}
    busiest = max(per_hour, key=lambda item: item["total"]) if per_hour else None
    return {
        "tanggal_wib": midnight_wib(now).date().isoformat(),
        "kendaraan_terhitung": nonzero_totals or totals,
        "total_kendaraan": sum(totals.values()),
        "menit_teramati": round(duration_total / 60, 1),
        "per_jam_wib": per_hour,
        "jam_tersibuk_wib": busiest["jam_wib"] if busiest else None,
        "catatan": "jumlah kendaraan unik yang melintas sejak 00:00 WIB selama kamera aktif",
    }


def today_counts(
    rows: Collection[tuple[datetime, dict | None, float | None]], now: datetime
) -> dict | None:
    """Vehicles that actually crossed the monitored area today (WIB), per type and hour."""
    if not rows:
        return None
    crossings = [
        (captured_at.astimezone(WIB).hour, counts or {})
        for captured_at, counts, _ in rows
    ]
    totals = _add_up(counts for _, counts in crossings)
    hourly = {
        hour: _add_up(counts for h, counts in crossings if h == hour)
        for hour in sorted({hour for hour, counts in crossings if counts})
    }
    per_hour = [
        {"jam_wib": f"{hour:02d}:00", "total": sum(counts.values()), **counts}
        for hour, counts in hourly.items()
    ]
    busiest = max(per_hour, key=lambda item: item["total"]) if per_hour else None
    return {
        "tanggal_wib": midnight_wib(now).date().isoformat(),
        "kendaraan_terhitung": totals,
        "total_kendaraan": sum(totals.values()),
        "menit_teramati": round(
            reduce(add, (float(row[2] or 0) for row in rows), 0.0) / 60, 1
        ),
        "per_jam_wib": per_hour,
        "jam_tersibuk_wib": busiest["jam_wib"] if busiest else None,
        "catatan": "jumlah kendaraan unik yang melintas sejak 00:00 WIB selama kamera aktif",
    }


def _add_up(counts: Iterable[Mapping]) -> dict[str, int]:
    items = list(counts)
    return {
        key: sum(int(item.get(key) or 0) for item in items)
        for key in dict.fromkeys(key for item in items for key in item)
    }


def segment_context(
    segment: RoadSegment, display: DisplayFact | None, history: dict | None
) -> dict:
    emission = display.emission if display else None
    return {
        "road_segment_id": segment.road_segment_id,
        "name": segment.name,
        "length_km": segment.length_km,
        "observed_at": iso_wib(emission.period_end) if emission else None,
        "data_status": display.data_status if display else "unavailable",
        "is_estimated": bool(display and display.data_status != OBSERVED),
        "borrowed_from": display.borrowed_from if display else None,
        "is_static": bool(display and display.is_static),
        "is_interpolated": bool(display and display.is_interpolated),
        "vehicle_count_semantics": emission.vehicle_count_semantics
        if emission
        else None,
        "emissions_kg_h": _emissions_kg_h(
            emission.pollutant_totals_g_h if emission else None
        ),
        "volume_per_hour": emission.volume_per_hour if emission else None,
        "vkt_km_h": emission.vkt_km_h if emission else None,
        "raw_counts": emission.raw_counts if emission else None,
        "history": history,
    }


def overview_payload(context: dict) -> dict:
    """Small, prompt-shaped view of the overview context."""
    segment = context.get("segment") or {}
    emissions = {
        key: value
        for key, value in (segment.get("emissions_kg_h") or {}).items()
        if value is not None
    }
    physical_keys = {pollutant.lower() for pollutant in POLLUTANTS}
    physical_emissions = {
        key: value for key, value in emissions.items() if key in physical_keys
    }
    history = segment.get("history") or {}
    return {
        "scope": "overview",
        "satuan_emisi": "kg/jam (jumlah delapan polutan fisik; co2eq metrik turunan GWP100)",
        "kamera": context.get("camera"),
        "segmen": {
            "road_segment_id": segment.get("road_segment_id"),
            "nama": segment.get("name"),
            "panjang_km": segment.get("length_km"),
            "status_data": segment.get("data_status"),
            "teramati_pada": segment.get("observed_at"),
        },
        "total_emisi_kg_h": round(sum(physical_emissions.values()), 4)
        if physical_emissions
        else None,
        "emisi_kg_h": emissions or None,
        "jumlah_sampel_historis": history.get("sample_count"),
        "volume_rata_rata_per_jam": history.get("avg_volume_per_hour"),
        "vkt_rata_rata_km_jam": history.get("avg_vkt_km_h"),
        "hari_ini": context.get("today"),
        "live_sekarang": context.get("live_now"),
    }


VERIFY_OK = "ok"
VERIFY_EMPTY = "empty"
VERIFY_DEGENERATE = "degenerate"


def verify_context_result(context: dict | None, scope: dict | None = None) -> str:
    """Cheap, non-LLM sanity check on a built context before answering.

    Returns ``ok``, ``empty`` (nothing retrieved), or ``degenerate`` (scope
    resolved but every metric is null/zero, which usually means entity
    misresolution rather than a genuine "nothing here" answer).
    """
    if not context:
        return VERIFY_EMPTY
    kind = (scope or {}).get("kind") or context.get("scope")
    if kind is None and "segment" in context:
        kind = "segment"
    if kind == "meta":
        return VERIFY_OK
    if kind == "overview":
        if (
            context.get("total_emisi_kg_h") is not None
            or context.get("jumlah_sampel_historis")
            or context.get("hari_ini")
            or context.get("live_sekarang")
        ):
            return VERIFY_OK
        return VERIFY_DEGENERATE
    if kind == "segment":
        segment = context.get("segment") or {}
        if any(
            isinstance(value, (int, float)) and value
            for value in (segment.get("emissions_kg_h") or {}).values()
        ):
            return VERIFY_OK
        if context.get("hourly_series") or (segment.get("history") or {}).get(
            "sample_count"
        ):
            return VERIFY_OK
        if context.get("today") or context.get("live_now"):
            return VERIFY_OK
        return VERIFY_DEGENERATE
    return VERIFY_OK


def context_digest(context: dict | None) -> str:
    """Stable fingerprint of the data an answer is grounded in (timestamps excluded)."""
    stable = {
        # Live occupancy flickers every second; only its counts change the answer.
        key: {"vehicles_in_view": value.get("vehicles_in_view")}
        if key == "live_now" and isinstance(value, dict)
        else value
        for key, value in (context or {}).items()
        if key != "generated_at"
    }
    encoded = json.dumps(stable, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:16]


def chat_cache_key(message: str, scope: dict, history: list[dict]) -> str:
    """Cache identity includes the resolved scope and answer language."""
    identity = "".join(
        [
            (message or "").casefold(),
            json.dumps(scope, sort_keys=True, default=str),
            *(f"{turn['role']}:{turn['content']}" for turn in history[-4:]),
        ]
    )
    return f"bangjo:chat:{hashlib.sha256(identity.encode()).hexdigest()}"
