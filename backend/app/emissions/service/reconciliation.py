"""Reconcile closed, epoch-aligned segment windows from durable observations."""

import logging
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from itertools import groupby

from app.core.config import settings
from app.core.database import SyncSessions
from app.emissions import repository
from app.emissions.domain.fact_serializer import serialize_model
from app.emissions.domain.reconciliation import (
    observation_signature,
    pick_observations,
    reconciliation_start,
    window_start,
)
from app.emissions.domain.segment_emission import calculate_segment_emission
from app.emissions.model import SegmentEmission, SegmentTrafficObservationRecord
from app.live.repository import writer
from app.live.repository.writer import LivePublisher
from app.segments import repository as segment_repository
from app.segments.model import RoadSegment

logger = logging.getLogger(__name__)


def reconcile(
    open_db: SyncSessions,
    live: LivePublisher,
    *,
    open_read_db: SyncSessions | None = None,
) -> dict:
    """Turn closed observation windows into ledger rows. Safe to call from any process."""
    with repository.reconciliation_lock() as owned:
        if not owned:
            return {"calculated": 0, "skipped": 0, "reasons": {"locked": 1}}
        return _reconcile(open_db, live, open_read_db or open_db)


def _reconcile(
    open_db: SyncSessions, live: LivePublisher, open_read_db: SyncSessions
) -> dict:
    outcomes = Counter(
        outcome
        for segment in segment_repository.list_mapped(open_read_db)
        for outcome in _outcomes(open_db, open_read_db, live, segment)
    )
    return {
        "calculated": outcomes["calculated"],
        "skipped": outcomes["calculation_failed"],
        "reasons": {
            reason: count
            for reason, count in outcomes.items()
            if reason != "calculated"
        },
    }


def _outcomes(
    open_db: SyncSessions,
    open_read_db: SyncSessions,
    live: LivePublisher,
    segment: RoadSegment,
) -> Iterator[str]:
    try:
        yield from _reconcile_segment(open_db, open_read_db, live, segment)
    except Exception:
        logger.exception(
            "segment_emission_calculation_failed",
            extra={"segment_id": segment.road_segment_id},
        )
        yield "calculation_failed"


def _reconcile_segment(
    open_db: SyncSessions,
    open_read_db: SyncSessions,
    live: LivePublisher,
    segment: RoadSegment,
) -> Iterator[str]:
    """Yield "calculated" per stored window, and a reason for anything unusual."""
    seconds = settings.SEGMENT_OBSERVATION_WINDOW_SECONDS
    closed_end = window_start(datetime.now(UTC), seconds)
    last_start, earliest, next_observation = repository.load_reconciliation_bounds(
        open_read_db, segment.id, seconds
    )
    if earliest is None:
        yield "no_records"
        return
    # Replay recent windows for late inserts; catch up in bounded
    # batches after worker outages, using the durable last fact.
    start = reconciliation_start(earliest, last_start, next_observation, seconds)
    end = min(closed_end, start + timedelta(seconds=120 * seconds))
    if start >= end:
        return

    def window_of(record: SegmentTrafficObservationRecord) -> datetime:
        return window_start(record.captured_at, seconds)

    records, existing_signatures = repository.load_reconciliation_batch(
        open_read_db, segment.id, start, end
    )
    pending_results: list[dict] = []
    pending_outcomes: list[str] = []
    for period_start, window in groupby(sorted(records, key=window_of), key=window_of):
        prepared, note = _prepare_window(
            segment,
            period_start,
            list(window),
            existing_signatures.get(period_start),
            seconds,
        )
        if prepared is None:
            continue
        pending_results.append(prepared)
        pending_outcomes.append("calculated")
        if note:
            pending_outcomes.append(note)

    if pending_results:
        repository.save_segment_emissions(open_db, segment.id, pending_results)
        for result in pending_results:
            logger.info(
                "segment_flow_calculated",
                extra={
                    "segment_id": segment.road_segment_id,
                    "period_start": result["period_start"].isoformat(),
                    "vehicle_count_semantics": result["vehicle_count_semantics"],
                    "flow_count": result["raw_counts"],
                    "volume_per_hour": result["volume_per_hour"],
                    "vkt_km_h": result["vkt_km_h"],
                    "calculation_mode": result["calculation_mode"],
                    "calculation_version": 2,
                },
            )
    yield from pending_outcomes

    # Retry Redis on every tick, including ticks without new facts.
    latest = repository.latest_live(open_read_db, segment.id)
    if latest:
        _publish(live, segment, latest)


def _prepare_window(
    segment: RoadSegment,
    period_start: datetime,
    window: list[SegmentTrafficObservationRecord],
    previous_signature: str | None,
    seconds: int,
) -> tuple[dict | None, str | None]:
    observations, note = pick_observations(window, segment.road_segment_id)
    signature = observation_signature(observations)
    if previous_signature == signature:
        return None, None
    result = calculate_segment_emission(
        observations,
        period_start=period_start,
        period_end=period_start + timedelta(seconds=seconds),
        road_length_km=segment.length_km,
    )
    return (
        {
            **result,
            "calculated_at": datetime.now(UTC),
            "calculation_metadata": {
                **result["calculation_metadata"],
                "observation_signature": signature,
                "selection_note": note,
            },
        },
        note,
    )


def _publish(
    live: LivePublisher, segment: RoadSegment, emission: SegmentEmission
) -> None:
    population = (segment.spatial_metadata or {}).get("population_context") or {}
    primary = population.get("primary") or {}
    payload = {
        **serialize_model(
            segment, emission, datetime.now(UTC), settings.fact_stale_after_seconds
        ),
        "total_emission_g_h": sum((emission.pollutant_totals_g_h or {}).values()),
        "total_emission_basis": "sum_of_eight_pollutant_mass_rates_g_h",
        "pollutant_totals": emission.pollutant_totals_g_h,
        "calculated_at": emission.calculated_at.isoformat(),
        "volume_status": "estimated"
        if emission.vehicle_count_semantics == "snapshot_occupancy"
        else "calculated",
        "population_context": population,
        "population": primary.get("population"),
        "population_district": primary.get("district_name"),
    }
    try:
        writer.publish_segment_state(live, segment.road_segment_id, payload)
    except Exception:
        logger.warning(
            "segment_realtime_unavailable_fact_committed",
            extra={"segment_id": segment.road_segment_id},
            exc_info=True,
        )
