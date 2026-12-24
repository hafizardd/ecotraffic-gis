from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.emissions import repository as emission_repository
from app.emissions.domain.display_fact import UNAVAILABLE, DisplayFact
from app.emissions.model import SegmentEmission
from app.emissions.service import display_fact
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments import repository
from app.segments.model import RoadSegment


def _iso(value):
    return value.isoformat() if value is not None else None


async def geojson(db: AsyncSession) -> dict:
    segments = await repository.list_live_with_geojson(db)
    facts = await display_fact.get_all(
        db, known_segment_ids=[segment.road_segment_id for segment, _ in segments]
    )
    now = datetime.now(UTC)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": geometry,
                "properties": _properties(
                    segment,
                    facts.get(segment.road_segment_id)
                    or DisplayFact(emission=None, data_status=UNAVAILABLE),
                    now,
                ),
            }
            for segment, geometry in segments
        ],
    }


def _properties(segment: RoadSegment, fact: DisplayFact, now: datetime) -> dict:
    spatial_metadata = segment.spatial_metadata or {}
    population_context = spatial_metadata.get("population_context")
    primary = (population_context or {}).get("primary") or {}
    return {
        "segment_id": segment.road_segment_id,
        "name": segment.name,
        "length_km": segment.length_km,
        "pollutant_totals": None,
        "volume_per_hour": None,
        "total_emission_g_h": None,
        "freshness_status": "unknown",
        "data_age_seconds": None,
        "vehicle_count_semantics": "unknown",
        "source_cameras": [],
        "population": segment.population,
        "population_district": primary.get("district_name"),
        "population_context": population_context,
        "period_start": None,
        "period_end": None,
        "observed_at": None,
        "calculated_at": None,
        "source_streams": [],
        "aggregation_policy": None,
        "source_observation_count": None,
        "volume_status": "unavailable",
        "calculation_version": None,
        "data_status": fact.data_status,
        "borrowed_from": fact.borrowed_from,
        "is_static": fact.is_static,
        "is_interpolated": fact.is_interpolated,
        **(_measured(fact.emission, now) if fact.emission else {}),
    }


def _measured(emission: SegmentEmission, now: datetime) -> dict:
    pollutant_totals = emission.pollutant_totals_g_h
    freshness = classify_freshness(
        emission.period_end,
        now=now,
        policy=FreshnessPolicy.from_settings(settings),
    )
    return {
        "pollutant_totals": pollutant_totals,
        "volume_per_hour": emission.volume_per_hour,
        "total_emission_g_h": sum(pollutant_totals.values())
        if pollutant_totals
        else None,
        "freshness_status": freshness.status.value,
        "data_age_seconds": freshness.age_seconds,
        "vehicle_count_semantics": emission.vehicle_count_semantics,
        "source_cameras": emission.source_cameras,
        "source_streams": emission.source_streams,
        "aggregation_policy": emission.aggregation_policy,
        "source_observation_count": emission.source_observation_count,
        "volume_status": "estimated"
        if emission.vehicle_count_semantics == "snapshot_occupancy"
        else "calculated",
        "period_start": _iso(emission.period_start),
        "period_end": _iso(emission.period_end),
        "observed_at": _iso(emission.period_end),
        "calculated_at": _iso(emission.calculated_at),
        "calculation_version": emission.calculation_version,
    }


async def diagnostics(db: AsyncSession) -> dict:
    segments = await repository.list_all(db)
    mapped = await repository.list_mapped_ids(db)
    latest_observation = await emission_repository.latest_observation_times(db)
    latest_calculation = await emission_repository.latest_calculation_times(db)
    return {
        "total_segments": len(segments),
        "segments_with_active_mappings": len(mapped),
        "segments_with_recent_observations": len(latest_observation),
        "segments_with_current_calculations": len(latest_calculation),
        "segments_without_camera_coverage": [
            s.road_segment_id for s in segments if s.id not in mapped
        ],
        "cameras_without_mappings": [],
        "cameras_with_stale_mappings": [],
        "latest_observation_time_per_segment": {
            str(k): v for k, v in latest_observation.items()
        },
        "latest_calculation_time_per_segment": {
            str(k): v for k, v in latest_calculation.items()
        },
    }
