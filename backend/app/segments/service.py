from datetime import UTC, datetime

from app.core.config import settings
from app.emissions.domain.display_fact import UNAVAILABLE, DisplayFact
from app.emissions.repository import EmissionRepository
from app.emissions.service.display_fact import DisplayFactService
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments.repository import SegmentRepository


def _iso(value):
    return value.isoformat() if value is not None else None


class SegmentService:
    def __init__(
        self,
        repository: SegmentRepository,
        emissions: EmissionRepository,
        facts: DisplayFactService,
    ) -> None:
        self.repository = repository
        self.emissions = emissions
        self.facts = facts

    async def geojson(self) -> dict:
        facts = await self.facts.get_all()
        features = []
        for segment, geometry in await self.repository.list_live_with_geojson():
            fact = facts.get(segment.road_segment_id) or DisplayFact(
                emission=None, data_status=UNAVAILABLE
            )
            emission = fact.emission
            spatial_metadata = segment.spatial_metadata or {}
            population_context = spatial_metadata.get("population_context")
            primary = (population_context or {}).get("primary") or {}
            properties = {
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
            }
            if emission:
                pollutant_totals = emission.pollutant_totals_g_h
                freshness = classify_freshness(
                    emission.period_end,
                    now=datetime.now(UTC),
                    policy=FreshnessPolicy.from_settings(settings),
                )
                properties.update(
                    {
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
                )
            features.append(
                {"type": "Feature", "geometry": geometry, "properties": properties}
            )
        return {"type": "FeatureCollection", "features": features}

    async def diagnostics(self) -> dict:
        segments = await self.repository.list_all()
        mapped = await self.repository.list_mapped_ids()
        observations = await self.emissions.list_observations()
        calculations = await self.emissions.list_segment_emissions()
        latest_observation = {}
        latest_calculation = {}
        for item in observations:
            latest_observation[item.road_segment_id] = max(
                latest_observation.get(item.road_segment_id, item.captured_at),
                item.captured_at,
            )
        for item in calculations:
            latest_calculation[item.road_segment_id] = max(
                latest_calculation.get(item.road_segment_id, item.calculated_at),
                item.calculated_at,
            )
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
