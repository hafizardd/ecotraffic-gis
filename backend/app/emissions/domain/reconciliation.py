"""Which closed observation windows still need a ledger row, and from what data."""

import hashlib
import json
from datetime import UTC, datetime, timedelta

from app.emissions.domain.segment_observation import (
    SegmentTrafficObservation,
    VehicleCountSemantics,
)


def _record_to_observation(record, segment_id):
    return SegmentTrafficObservation(
        record.camera_identifier,
        segment_id,
        record.lane_or_stream_id,
        record.captured_at,
        record.observation_duration_seconds,
        record.raw_detected_count,
        VehicleCountSemantics(record.vehicle_count_semantics),
    )


def pick_observations(records, segment_id):
    priority = {"interval_count": 0, "vehicles_per_hour": 1, "snapshot_occupancy": 2}
    semantics = min(
        (r.vehicle_count_semantics for r in records), key=lambda s: priority[s]
    )
    chosen = [r for r in records if r.vehicle_count_semantics == semantics]
    note = "mixed_semantics_flow_preferred" if len(chosen) != len(records) else None
    return [_record_to_observation(r, segment_id) for r in chosen], note


def window_start(moment, seconds):
    return datetime.fromtimestamp(int(moment.timestamp() // seconds) * seconds, UTC)


def reconciliation_start(earliest, last_start, next_observation, seconds):
    start = (
        max(earliest, last_start - timedelta(seconds=12 * seconds))
        if last_start
        else earliest
    )
    # A long camera outage must not strand the cursor in an empty 120-window
    # batch forever. Jump to the next durable observation when necessary.
    if next_observation and next_observation >= start + timedelta(
        seconds=120 * seconds
    ):
        start = next_observation - timedelta(seconds=12 * seconds)
    return window_start(start, seconds)


def observation_signature(observations: list[SegmentTrafficObservation]) -> str:
    return hashlib.sha256(
        json.dumps(
            sorted(
                (o.to_payload() for o in observations),
                key=lambda o: (o["camera_id"], o["captured_at"]),
            ),
            sort_keys=True,
        ).encode()
    ).hexdigest()
