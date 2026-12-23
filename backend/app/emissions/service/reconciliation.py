"""Reconcile closed, epoch-aligned segment windows from durable observations."""

import logging
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

from app.core.config import settings
from app.emissions.domain.fact_serializer import serialize_model
from app.emissions.domain.reconciliation import (
    observation_signature,
    pick_observations,
    reconciliation_start,
    window_start,
)
from app.emissions.domain.segment_emission import calculate_segment_emission
from app.emissions.model import SegmentEmission
from app.emissions.repository import SyncEmissionRepository
from app.live.repository.writer import LiveWriter
from app.segments.model import RoadSegment
from app.segments.repository import SyncSegmentRepository

logger = logging.getLogger(__name__)


class ReconciliationService:
    def __init__(
        self,
        repository: SyncEmissionRepository,
        segments: SyncSegmentRepository,
        live: LiveWriter,
    ) -> None:
        self.repository = repository
        self.segments = segments
        self.live = live

    def reconcile(self) -> dict:
        """Turn closed observation windows into ledger rows. Safe to call from any process."""
        with self.repository.reconciliation_lock() as owned:
            if not owned:
                return {"calculated": 0, "skipped": 0, "reasons": {"locked": 1}}
            return self._reconcile()

    def _reconcile(self) -> dict:
        counts = Counter(calculated=0, skipped=0)
        reasons = Counter()
        for segment in self.segments.list_mapped():
            try:
                self._reconcile_segment(segment, counts, reasons)
            except Exception:
                logger.exception(
                    "segment_emission_calculation_failed",
                    extra={"segment_id": segment.road_segment_id},
                )
                counts["skipped"] += 1
                reasons["calculation_failed"] += 1
        return {**counts, "reasons": dict(reasons)}

    def _reconcile_segment(
        self, segment: RoadSegment, counts: Counter, reasons: Counter
    ) -> None:
        seconds = settings.SEGMENT_OBSERVATION_WINDOW_SECONDS
        closed_end = window_start(datetime.now(UTC), seconds)
        last_start = self.repository.last_live_period_start(segment.id)
        earliest = self.repository.first_observation_at(segment.id)
        if earliest is None:
            reasons["no_records"] += 1
            return
        # Replay recent windows for late inserts; catch up in bounded
        # batches after worker outages, using the durable last fact.
        next_observation = None
        if last_start:
            next_observation = self.repository.first_observation_at(
                segment.id, since=last_start + timedelta(seconds=seconds)
            )
        start = reconciliation_start(earliest, last_start, next_observation, seconds)
        end = min(closed_end, start + timedelta(seconds=120 * seconds))
        if start >= end:
            return
        windows = defaultdict(list)
        for record in self.repository.list_observations(segment.id, start, end):
            windows[window_start(record.captured_at, seconds)].append(record)
        existing = {
            e.period_start: e
            for e in self.repository.list_segment_emissions(segment.id, start, end)
        }
        for period_start, window in sorted(windows.items()):
            observations, note = pick_observations(window, segment.road_segment_id)
            signature = observation_signature(observations)
            previous = existing.get(period_start)
            if (
                previous
                and (previous.ahp_metadata or {})
                .get("calculation_metadata", {})
                .get("observation_signature")
                == signature
            ):
                continue
            result = calculate_segment_emission(
                observations,
                period_start=period_start,
                period_end=period_start + timedelta(seconds=seconds),
                road_length_km=segment.length_km,
            )
            self.repository.save_segment_emission(
                segment.id,
                {
                    **result,
                    "calculated_at": datetime.now(UTC),
                    "calculation_metadata": {
                        **result["calculation_metadata"],
                        "observation_signature": signature,
                        "selection_note": note,
                    },
                },
            )
            counts["calculated"] += 1
            logger.info(
                "segment_flow_calculated",
                extra={
                    "segment_id": segment.road_segment_id,
                    "period_start": period_start.isoformat(),
                    "vehicle_count_semantics": result["vehicle_count_semantics"],
                    "flow_count": result["raw_counts"],
                    "volume_per_hour": result["volume_per_hour"],
                    "vkt_km_h": result["vkt_km_h"],
                    "calculation_mode": result["calculation_mode"],
                    "calculation_version": 2,
                },
            )
            if note:
                reasons[note] += 1
        # Retry Redis on every tick, including ticks without new facts.
        latest = self.repository.latest_live(segment.id)
        if latest:
            self._publish(segment, latest)

    def _publish(self, segment: RoadSegment, emission: SegmentEmission) -> None:
        payload = serialize_model(
            segment, emission, datetime.now(UTC), settings.fact_stale_after_seconds
        )
        payload.update(
            total_emission_g_h=sum((emission.pollutant_totals_g_h or {}).values()),
            total_emission_basis="sum_of_eight_pollutant_mass_rates_g_h",
            pollutant_totals=emission.pollutant_totals_g_h,
            calculated_at=emission.calculated_at.isoformat(),
            volume_status="estimated"
            if emission.vehicle_count_semantics == "snapshot_occupancy"
            else "calculated",
        )
        population = (segment.spatial_metadata or {}).get("population_context") or {}
        primary = population.get("primary") or {}
        payload.update(
            population_context=population,
            population=primary.get("population"),
            population_district=primary.get("district_name"),
        )
        try:
            self.live.publish_segment_state(segment.road_segment_id, payload)
        except Exception:
            logger.warning(
                "segment_realtime_unavailable_fact_committed",
                extra={"segment_id": segment.road_segment_id},
                exc_info=True,
            )
