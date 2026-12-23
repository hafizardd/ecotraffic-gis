from datetime import UTC, datetime
from functools import reduce
from itertools import groupby
from operator import add

from sqlalchemy.ext.asyncio import AsyncSession

from app.cameras import repository as camera_repository
from app.core.config import settings
from app.core.errors import BadRequest, NotFound
from app.emissions import repository
from app.emissions.domain.camera_aggregation import EMISSION_RATE_FIELDS
from app.emissions.domain.display_fact import UNAVAILABLE, DisplayFact
from app.emissions.model import Emission, EmissionAggregate, SegmentEmission
from app.emissions.schema import (
    CameraEmissionsResponse,
    EmissionRow,
    EmissionSummaryResponse,
    SegmentEmissionMapItem,
    SegmentEmissionResponse,
    VehicleSummary,
)
from app.emissions.service import display_fact
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments import repository as segment_repository


async def camera_history(
    db: AsyncSession, camera_id: str, limit: int
) -> CameraEmissionsResponse:
    camera = await camera_repository.get(db, camera_id)
    if camera is None:
        raise NotFound(f"Camera '{camera_id}' not found.")
    emissions = sorted(
        await repository.list_camera_history(db, camera.id, limit),
        key=_history_timestamp,
        reverse=True,
    )[:limit]
    emissions = list(reversed(emissions))  # oldest first for chart

    return CameraEmissionsResponse(
        camera_id=camera_id,
        total_records=len(emissions),
        emissions=[EmissionRow.model_validate(e) for e in emissions],
    )


async def summary(db: AsyncSession) -> EmissionSummaryResponse:
    camera_pk = await camera_repository.get_active_tracked_id(db)
    aggregate = None
    if camera_pk is not None:
        aggregate = await repository.latest_aggregate(db, camera_pk)

    last_updated = aggregate.period_end if aggregate is not None else None
    freshness = classify_freshness(
        last_updated,
        now=datetime.now(UTC),
        policy=FreshnessPolicy.from_settings(settings),
    )
    active = 1 if camera_pk is not None else 0
    return EmissionSummaryResponse(
        total_cameras_active=active,
        **{
            field: round(
                getattr(aggregate, field) if aggregate is not None else 0.0,
                2 if field.endswith("g_per_min") else 4,
            )
            for field in EMISSION_RATE_FIELDS
        },  # ty: ignore[invalid-argument-type]
        by_vehicle=VehicleSummary(
            car=aggregate.car if aggregate is not None else 0,
            motorcycle=aggregate.motorcycle if aggregate is not None else 0,
            bus=aggregate.bus if aggregate is not None else 0,
            truck=aggregate.truck if aggregate is not None else 0,
        ),
        last_updated=last_updated,
        active_cameras=active,
        live_cameras=active,
        historical_cameras=0,
        fresh_camera_states=1 if freshness.status.value == "fresh" else 0,
        stale_camera_states=1 if freshness.status.value == "stale" else 0,
        latest_observation_at=last_updated,
        latest_processing_at=last_updated,
        freshness_status=freshness.status.value,
    )


async def segment_map(db: AsyncSession) -> list[SegmentEmissionMapItem]:
    facts = await display_fact.get_all(db)
    segments = await segment_repository.list_live(db)
    now = datetime.now(UTC)
    return [
        _map_item(
            segment.road_segment_id,
            facts.get(segment.road_segment_id)
            or DisplayFact(emission=None, data_status=UNAVAILABLE),
            now,
        )
        for segment in segments
    ]


def _map_item(
    road_segment_id: str, fact: DisplayFact, now: datetime
) -> SegmentEmissionMapItem:
    emission = fact.emission
    if emission is None:
        return SegmentEmissionMapItem(
            road_segment_id=road_segment_id,
            total_emission=None,
            calculated_at=None,
            observed_at=None,
            data_age_seconds=None,
            freshness_status="unknown",
            vehicle_count_semantics="unknown",
            source_cameras=[],
            data_status=fact.data_status,
            borrowed_from=fact.borrowed_from,
            is_static=fact.is_static,
            is_interpolated=fact.is_interpolated,
        )
    freshness = classify_freshness(
        emission.period_end,
        now=now,
        policy=FreshnessPolicy.from_settings(settings),
    )
    return SegmentEmissionMapItem(
        road_segment_id=road_segment_id,
        total_emission=(
            sum(emission.pollutant_totals_g_h.values())
            if emission.pollutant_totals_g_h
            else None
        ),
        calculated_at=emission.calculated_at,
        observed_at=emission.period_end,
        data_age_seconds=freshness.age_seconds,
        freshness_status=freshness.status.value,
        vehicle_count_semantics=emission.vehicle_count_semantics,
        source_cameras=emission.source_cameras,
        data_status=fact.data_status,
        borrowed_from=fact.borrowed_from,
        is_static=fact.is_static,
        is_interpolated=fact.is_interpolated,
    )


async def segment_history(
    db: AsyncSession,
    segment_id: str | None,
    from_: str | None,
    to: str | None,
    bucket: str,
) -> list[dict]:
    if bucket != "hour":
        raise BadRequest("Only bucket=hour is supported in v1.")
    start, end = _parse_bound(from_), _parse_bound(to)
    rows = await repository.list_segment_history(db, segment_id, start, end)
    # Rows come ordered by period_end, so each hour is one run.
    return [
        _hourly_average(hour, road_segment_id, emissions)
        for hour, run in groupby(rows, key=lambda row: _hour(row[1]))
        for road_segment_id, emissions in _by_segment(list(run)).items()
    ]


def _hour(emission: SegmentEmission) -> str:
    return emission.period_end.replace(minute=0, second=0, microsecond=0).isoformat()


def _by_segment(
    rows: list[tuple[str, SegmentEmission]],
) -> dict[str, list[SegmentEmission]]:
    return {
        segment_id: [emission for owner, emission in rows if owner == segment_id]
        for segment_id in dict.fromkeys(owner for owner, _ in rows)
    }


def _hourly_average(
    hour: str, road_segment_id: str, emissions: list[SegmentEmission]
) -> dict:
    return {
        "bucket_start": hour,
        "segment_id": road_segment_id,
        "avg_total_emission_g_h": _mean_total(
            [emission.pollutant_totals_g_h for emission in emissions]
        ),
        "avg_volume_per_hour": _mean_total(
            [emission.volume_per_hour for emission in emissions]
        ),
        "sample_count": len(emissions),
    }


def _mean_total(rates: list[dict | None]) -> float:
    totals = (sum(float(v) for v in (rate or {}).values()) for rate in rates)
    # Not sum(): it rounds floats differently from adding one sample at a time.
    return reduce(add, totals, 0.0) / len(rates)


async def segment_detail(
    db: AsyncSession, road_segment_id: str
) -> SegmentEmissionResponse:
    segment = await segment_repository.get(db, road_segment_id)
    if segment is None:
        raise NotFound(f"Road segment '{road_segment_id}' not found")
    fact = await display_fact.get(db, road_segment_id)
    emission = fact.emission if fact else None
    spatial_metadata = segment.spatial_metadata or {}
    population_context = spatial_metadata.get("population_context")
    display = {
        "data_status": fact.data_status if fact else UNAVAILABLE,
        "borrowed_from": fact.borrowed_from if fact else None,
        "is_static": fact.is_static if fact else False,
        "is_interpolated": fact.is_interpolated if fact else False,
    }
    if emission is None:
        return SegmentEmissionResponse(
            road_segment_id=segment.road_segment_id,
            name=segment.name,
            length_km=segment.length_km,
            period_start=None,
            period_end=None,
            calculated_at=None,
            raw_counts=None,
            volume_per_hour=None,
            vkt_km_h=None,
            pollutant_totals_g_h=None,
            category_pollutant_breakdown_g_h=None,
            provenance={},
            volume_status="unavailable",
            vehicle_count_semantics="unknown",
            freshness_status="unknown",
            population=segment.population,
            population_district=(population_context or {})
            .get("primary", {})
            .get("district_name"),
            population_context=population_context,
            **display,
        )
    volume_status = (
        "unavailable"
        if emission.volume_per_hour is None
        else (
            "estimated"
            if emission.vehicle_count_semantics == "snapshot_occupancy"
            or display["data_status"] == "estimated"
            else "calculated"
        )
    )
    return SegmentEmissionResponse(
        road_segment_id=segment.road_segment_id,
        name=segment.name,
        length_km=segment.length_km,
        period_start=emission.period_start,
        period_end=emission.period_end,
        calculated_at=emission.calculated_at,
        raw_counts=emission.raw_counts,
        volume_per_hour=emission.volume_per_hour,
        vkt_km_h=emission.vkt_km_h,
        pollutant_totals_g_h=emission.pollutant_totals_g_h,
        category_pollutant_breakdown_g_h=emission.category_pollutant_breakdown_g_h,
        provenance={
            "source_cameras": emission.source_cameras,
            "source_streams": emission.source_streams,
            "aggregation_policy": emission.aggregation_policy,
        },
        volume_status=volume_status,
        vehicle_count_semantics=emission.vehicle_count_semantics,
        freshness_status=classify_freshness(
            emission.period_end,
            now=datetime.now(UTC),
            policy=FreshnessPolicy.from_settings(settings),
        ).status.value,
        population=segment.population,
        population_district=(population_context or {})
        .get("primary", {})
        .get("district_name")
        if population_context
        else None,
        population_context=population_context,
        **display,
    )


def _parse_bound(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        raise BadRequest(f"Invalid datetime: {raw}")


def _history_timestamp(emission: Emission | EmissionAggregate) -> datetime:
    if isinstance(emission, EmissionAggregate):
        return emission.period_end
    return emission.timestamp
