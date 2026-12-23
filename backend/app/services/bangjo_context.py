"""Assemble the real, evidence-grounded context object Bang Jo narrates.

The system monitors one camera (``atcs_balaikota_timur``) and one road segment
(``SEG-0137`` / Jalan Kenari). Every field is a real query; missing pieces stay
``None`` - nothing is fabricated.
"""

import json
import logging
from collections import defaultdict
from datetime import UTC, datetime, timedelta, timezone

from sqlalchemy import Float, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cameras.model import Camera
from app.core.config import settings
from app.emissions.domain.display_fact import OBSERVED, DisplayFact
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission, SegmentTrafficObservationRecord
from app.emissions.repository import EmissionRepository, rate, source_mode_expression
from app.emissions.service.display_fact import DisplayFactService
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments.model import RoadSegment
from app.segments.repository import SegmentRepository
from app.services.bangjo_retrieval import SEGMENT_ID
from app.services.emission_analytics import VEHICLE_KEYS

SERIES_WINDOW_HOURS = 24
WIB = timezone(timedelta(hours=7))
logger = logging.getLogger(__name__)


async def build_display_fact(
    db: AsyncSession, road_segment_id: str
) -> DisplayFact | None:
    return await DisplayFactService(EmissionRepository(db), SegmentRepository(db)).get(
        road_segment_id
    )


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _emissions_kg_h(totals: dict | None) -> dict:
    return {
        pollutant.lower(): (
            totals[pollutant] / 1000
            if totals and totals.get(pollutant) is not None
            else None
        )
        for pollutant in POLLUTANTS
    }


def _hourly_point(emission: SegmentEmission) -> dict:
    metadata = emission.ahp_metadata or {}
    calc_meta = metadata.get("calculation_metadata") or {}
    return {
        "hour": emission.period_start.isoformat(),
        "emissions_kg_h": _emissions_kg_h(emission.pollutant_totals_g_h),
        "volume_per_hour": emission.volume_per_hour,
        "is_interpolated": bool(calc_meta.get("is_interpolated")),
        "interpolation_method": calc_meta.get("interpolation_method"),
    }


async def _camera_context(db: AsyncSession, now: datetime) -> dict | None:
    camera = (
        await db.execute(
            select(Camera)
            .where(Camera.camera_id.in_(settings.track_cams_list))
            .order_by(Camera.created_at)
            .limit(1)
        )
    ).scalar_one_or_none()
    if camera is None:
        return None
    freshness = classify_freshness(
        camera.last_success_at, now=now, policy=FreshnessPolicy.from_settings(settings)
    )
    return {
        "camera_id": camera.camera_id,
        "name": camera.name,
        "status": camera.status,
        "is_active": camera.is_active,
        "last_success_at": _iso(camera.last_success_at),
        "last_error_at": _iso(camera.last_error_at),
        "freshness_status": freshness.status.value,
        "data_age_seconds": freshness.age_seconds,
    }


async def _hourly_series(
    db: AsyncSession, segment_db_id, anchor: datetime | None
) -> list[dict]:
    """Available facts for the segment within the last 24h, oldest first."""
    start = (anchor or datetime.now(UTC)) - timedelta(hours=SERIES_WINDOW_HOURS - 1)
    rows = (
        (
            await db.execute(
                select(SegmentEmission)
                .where(
                    SegmentEmission.road_segment_id == segment_db_id,
                    SegmentEmission.period_start >= start,
                    source_mode_expression().notin_(["SYNTHETIC"]),
                )
                .order_by(SegmentEmission.period_start)
            )
        )
        .scalars()
        .all()
    )
    return [_hourly_point(emission) for emission in rows]


async def _history_summary(db: AsyncSession, segment_db_id) -> dict | None:
    """Mean volume, VKT and pollutant rates over every stored fact for the segment."""
    row = (
        (
            await db.execute(
                select(
                    func.count().label("sample_count"),
                    func.min(SegmentEmission.period_start).label("first_observed_at"),
                    func.max(SegmentEmission.period_end).label("last_observed_at"),
                    *[
                        func.avg(
                            cast(SegmentEmission.volume_per_hour[key].astext, Float)
                        ).label(f"{key}_veh_h")
                        for key in VEHICLE_KEYS
                    ],
                    *[
                        func.avg(
                            cast(SegmentEmission.vkt_km_h[key].astext, Float)
                        ).label(f"{key}_vkt")
                        for key in VEHICLE_KEYS
                    ],
                    *[
                        func.avg(
                            rate(SegmentEmission.pollutant_totals_g_h, pollutant)
                        ).label(pollutant.lower())
                        for pollutant in POLLUTANTS
                    ],
                ).where(
                    SegmentEmission.road_segment_id == segment_db_id,
                    source_mode_expression().notin_(["SYNTHETIC"]),
                )
            )
        )
        .mappings()
        .one()
    )
    if not row["sample_count"]:
        return None
    return {
        "sample_count": row["sample_count"],
        "first_observed_at": _iso(row["first_observed_at"]),
        "last_observed_at": _iso(row["last_observed_at"]),
        "avg_volume_per_hour": {key: row[f"{key}_veh_h"] for key in VEHICLE_KEYS},
        "avg_vkt_km_h": {key: row[f"{key}_vkt"] for key in VEHICLE_KEYS},
        "avg_emissions_kg_h": {
            pollutant.lower(): row[pollutant.lower()] for pollutant in POLLUTANTS
        },
    }


async def live_camera_now() -> dict | None:
    """What the Live page shows right now: vehicles in the camera area and the
    instantaneous emission estimate. Read from Redis or the in-process hub."""
    camera_id = settings.track_cams_list[0] if settings.track_cams_list else None
    if not camera_id:
        return None
    try:
        if settings.REDIS_URL:
            import redis.asyncio as aioredis

            from app.live.repository.camera_state import LatestEmissionStateStore

            client = aioredis.from_url(
                settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1
            )
            try:
                raw = await client.get(LatestEmissionStateStore.key_for(camera_id))
            finally:
                await client.aclose()
            state = json.loads(raw) if raw else None
        else:
            from app.live.repository.memory import live_hub

            state = live_hub.get_many_emissions([camera_id]).get(camera_id)
    except Exception:
        logger.warning("bangjo_live_state_unavailable", exc_info=True)
        return None
    if not state:
        return None
    instant = state.get("instant_emission") or {}
    return {
        "observed_at": state.get("captured_at") or state.get("timestamp"),
        "vehicles_in_view": state.get("occupancy"),
        "instant_co2_kg_h": instant.get("total_co2_kg_per_hr")
        if isinstance(instant, dict)
        else None,
        "catatan": "kendaraan yang sedang terlihat di area pantau kamera saat ini, bukan arus per jam",
    }


async def _today_counts(db: AsyncSession, segment_db_id, now: datetime) -> dict | None:
    """Vehicles that actually crossed the monitored area today (WIB), per type and hour."""
    midnight_wib = now.astimezone(WIB).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    rows = (
        await db.execute(
            select(
                SegmentTrafficObservationRecord.captured_at,
                SegmentTrafficObservationRecord.raw_detected_count,
                SegmentTrafficObservationRecord.observation_duration_seconds,
            ).where(
                SegmentTrafficObservationRecord.road_segment_id == segment_db_id,
                SegmentTrafficObservationRecord.captured_at
                >= midnight_wib.astimezone(UTC),
                SegmentTrafficObservationRecord.vehicle_count_semantics
                == "interval_count",
            )
        )
    ).all()
    if not rows:
        return None
    totals: dict[str, int] = defaultdict(int)
    hourly: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    observed_seconds = 0.0
    for captured_at, counts, duration in rows:
        hour = captured_at.astimezone(WIB).hour
        observed_seconds += float(duration or 0)
        for key, value in (counts or {}).items():
            totals[key] += int(value or 0)
            hourly[hour][key] += int(value or 0)
    per_hour = [
        {"jam_wib": f"{hour:02d}:00", "total": sum(counts.values()), **dict(counts)}
        for hour, counts in sorted(hourly.items())
    ]
    busiest = max(per_hour, key=lambda item: item["total"]) if per_hour else None
    return {
        "tanggal_wib": midnight_wib.date().isoformat(),
        "kendaraan_terhitung": dict(totals),
        "total_kendaraan": sum(totals.values()),
        "menit_teramati": round(observed_seconds / 60, 1),
        "per_jam_wib": per_hour,
        "jam_tersibuk_wib": busiest["jam_wib"] if busiest else None,
        "catatan": "jumlah kendaraan unik yang melintas sejak 00:00 WIB selama kamera aktif",
    }


async def build_context(
    db: AsyncSession, road_segment_id: str = SEGMENT_ID
) -> dict | None:
    segment = (
        await db.execute(
            select(RoadSegment).where(RoadSegment.road_segment_id == road_segment_id)
        )
    ).scalar_one_or_none()
    if segment is None:
        return None
    now = datetime.now(UTC)
    display = await build_display_fact(db, road_segment_id)
    emission = display.emission if display else None
    segment_db_id = emission.road_segment_id if emission is not None else segment.id
    return {
        "generated_at": now.isoformat(),
        "camera": await _camera_context(db, now),
        "segment": {
            "road_segment_id": segment.road_segment_id,
            "name": segment.name,
            "length_km": segment.length_km,
            "observed_at": _iso(emission.period_end) if emission else None,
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
            "history": await _history_summary(db, segment_db_id),
        },
        "hourly_series": await _hourly_series(
            db, segment_db_id, emission.period_end if emission else None
        ),
        "today": await _today_counts(db, segment.id, now),
        "live_now": await live_camera_now(),
    }


async def build_overview_context(db: AsyncSession) -> dict:
    """Dataset summary for the one monitored camera and segment."""
    context = await build_context(db, SEGMENT_ID) or {
        "generated_at": datetime.now(UTC).isoformat(),
        "camera": None,
        "segment": None,
        "hourly_series": [],
    }
    return {**context, "scope": "overview"}


def overview_payload(context: dict) -> dict:
    """Small, prompt-shaped view of :func:`build_overview_context`."""
    segment = context.get("segment") or {}
    emissions = {
        key: value
        for key, value in (segment.get("emissions_kg_h") or {}).items()
        if value is not None
    }
    history = segment.get("history") or {}
    return {
        "scope": "overview",
        "satuan_emisi": "kg/jam (jumlah seluruh polutan)",
        "kamera": context.get("camera"),
        "segmen": {
            "road_segment_id": segment.get("road_segment_id"),
            "nama": segment.get("name"),
            "panjang_km": segment.get("length_km"),
            "status_data": segment.get("data_status"),
            "teramati_pada": segment.get("observed_at"),
        },
        "total_emisi_kg_h": round(sum(emissions.values()), 4) if emissions else None,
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
