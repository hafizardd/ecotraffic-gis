from datetime import UTC, datetime

from app.cameras.repository import CameraRepository
from app.core.config import settings
from app.core.errors import BadRequest, NotFound
from app.emissions.domain.camera_aggregation import EMISSION_RATE_FIELDS
from app.emissions.domain.display_fact import UNAVAILABLE, DisplayFact
from app.emissions.model import Emission, EmissionAggregate
from app.emissions.repository import EmissionRepository
from app.emissions.schema import (
    CameraEmissionsResponse,
    EmissionRow,
    EmissionSummaryResponse,
    SegmentEmissionMapItem,
    SegmentEmissionResponse,
    VehicleSummary,
)
from app.emissions.service.display_fact import DisplayFactService
from app.live.domain import FreshnessPolicy, classify_freshness
from app.segments.repository import SegmentRepository


class EmissionService:
    def __init__(
        self,
        repository: EmissionRepository,
        cameras: CameraRepository,
        segments: SegmentRepository,
        facts: DisplayFactService,
    ) -> None:
        self.repository = repository
        self.cameras = cameras
        self.segments = segments
        self.facts = facts

    async def camera_history(
        self, camera_id: str, limit: int
    ) -> CameraEmissionsResponse:
        camera = await self.cameras.get(camera_id)
        if camera is None:
            raise NotFound(f"Camera '{camera_id}' not found.")
        emissions = await self.repository.list_camera_history(camera.id, limit)
        emissions.sort(key=_history_timestamp, reverse=True)
        emissions = emissions[:limit]
        emissions = list(reversed(emissions))  # oldest first for chart

        return CameraEmissionsResponse(
            camera_id=camera_id,
            total_records=len(emissions),
            emissions=[EmissionRow.model_validate(e) for e in emissions],
        )

    async def summary(self) -> EmissionSummaryResponse:
        camera_pk = await self.cameras.get_active_tracked_id()
        aggregate = None
        if camera_pk is not None:
            aggregate = await self.repository.latest_aggregate(camera_pk)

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

    async def segment_map(self) -> list[SegmentEmissionMapItem]:
        facts = await self.facts.get_all()
        items = []
        for segment in await self.segments.list_live():
            fact = facts.get(segment.road_segment_id) or DisplayFact(
                emission=None, data_status=UNAVAILABLE
            )
            emission = fact.emission
            if emission is None:
                items.append(
                    SegmentEmissionMapItem(
                        road_segment_id=segment.road_segment_id,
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
                )
                continue
            freshness = classify_freshness(
                emission.period_end,
                now=datetime.now(UTC),
                policy=FreshnessPolicy.from_settings(settings),
            )
            items.append(
                SegmentEmissionMapItem(
                    road_segment_id=segment.road_segment_id,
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
            )
        return items

    async def segment_history(
        self, segment_id: str | None, from_: str | None, to: str | None, bucket: str
    ) -> list[dict]:
        if bucket != "hour":
            raise BadRequest("Only bucket=hour is supported in v1.")
        start, end = _parse_bound(from_), _parse_bound(to)
        buckets: dict[tuple[str, str], dict] = {}
        for road_segment_id, emission in await self.repository.list_segment_history(
            segment_id, start, end
        ):
            totals = emission.pollutant_totals_g_h or {}
            total = sum(float(v) for v in totals.values())
            vol = emission.volume_per_hour or {}
            volume = sum(float(v) for v in vol.values())
            bucket_start = emission.period_end.replace(
                minute=0, second=0, microsecond=0
            ).isoformat()
            key = (bucket_start, road_segment_id)
            entry = buckets.setdefault(
                key,
                {
                    "bucket_start": bucket_start,
                    "segment_id": road_segment_id,
                    "total_sum": 0.0,
                    "volume_sum": 0.0,
                    "n": 0,
                },
            )
            entry["total_sum"] += total
            entry["volume_sum"] += volume
            entry["n"] += 1
        return [
            {
                "bucket_start": e["bucket_start"],
                "segment_id": e["segment_id"],
                "avg_total_emission_g_h": e["total_sum"] / e["n"],
                "avg_volume_per_hour": e["volume_sum"] / e["n"],
                "sample_count": e["n"],
            }
            for e in buckets.values()
        ]

    async def segment_detail(self, road_segment_id: str) -> SegmentEmissionResponse:
        segment = await self.segments.get(road_segment_id)
        if segment is None:
            raise NotFound(f"Road segment '{road_segment_id}' not found")
        fact = await self.facts.get(road_segment_id)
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
