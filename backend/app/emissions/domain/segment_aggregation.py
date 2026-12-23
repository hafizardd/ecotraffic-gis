"""Aggregate interval observations into segment-level traffic counts."""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from functools import reduce
from operator import add

from app.emissions.domain.segment_observation import SegmentTrafficObservation
from app.emissions.domain.tier2_factors import VEHICLE_CATEGORIES


class SegmentAggregationError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class SegmentAggregation:
    road_segment_id: str
    period_start: object
    period_end: object
    raw_counts: dict[str, float]
    source_cameras: tuple[str, ...]
    source_streams: tuple[str, ...]
    observation_count: int
    aggregation_policy: str
    observation_duration_seconds: float
    vehicle_count_semantics: str
    volume_per_hour: dict[str, float]
    stream_durations_seconds: dict[str, float]
    observed_at: datetime


def select_one_camera_per_stream(observations):
    """One camera per stream per window: latest ``captured_at`` wins, tie-break
    smallest ``camera_id``. Returns ``(selected, dropped_by_stream)``.

    Resolves camera collisions before scoring so a colliding segment still
    produces facts instead of tripping the aggregation guard.
    """
    by_stream = _by_stream(observations)
    winners = {
        stream: min(
            samples, key=lambda item: (-item.captured_at.timestamp(), item.camera_id)
        ).camera_id
        for stream, samples in by_stream.items()
    }
    return (
        [
            item
            for stream, samples in by_stream.items()
            for item in samples
            if item.camera_id == winners[stream]
        ],
        {
            stream: sorted(cameras - {winners[stream]})
            for stream, samples in by_stream.items()
            if len(cameras := {item.camera_id for item in samples}) > 1
        },
    )


def _by_stream(
    observations: Iterable[SegmentTrafficObservation],
) -> dict[str, list[SegmentTrafficObservation]]:
    """Streams in order of first appearance."""
    items = list(observations)
    return {
        stream: [item for item in items if item.lane_or_stream_id == stream]
        for stream in dict.fromkeys(item.lane_or_stream_id for item in items)
    }


def _total(values: Iterable[float]) -> float:
    # Not sum(): its compensated rounding would change stored facts in the last digit.
    return reduce(add, values, 0.0)


def aggregate_segment_observations(
    observations: Iterable[SegmentTrafficObservation],
    *,
    period_start,
    period_end,
    aggregation_policy: str = "sum_independent_streams",
) -> SegmentAggregation:
    observations = [
        item for item in observations if period_start <= item.captured_at < period_end
    ]
    if not observations:
        raise SegmentAggregationError("no observations in calculation period")
    segment_ids = {item.road_segment_id for item in observations}
    if len(segment_ids) != 1:
        raise SegmentAggregationError("observations must belong to one road segment")
    if aggregation_policy not in {"sum_independent_streams", "authoritative_camera"}:
        raise SegmentAggregationError(
            f"unsupported aggregation policy: {aggregation_policy}"
        )

    semantics = {item.vehicle_count_semantics.value for item in observations}
    if semantics not in (
        {"interval_count"},
        {"vehicles_per_hour"},
        {"snapshot_occupancy"},
    ):
        raise SegmentAggregationError(
            "only interval_count, vehicles_per_hour, or snapshot_occupancy observations can be scored"
        )
    if len(semantics) != 1:
        raise SegmentAggregationError(
            "observations must use one count semantics per calculation period"
        )

    by_stream = _by_stream(observations)
    shared = [
        stream
        for stream, samples in by_stream.items()
        if len({item.camera_id for item in samples}) > 1
    ]
    if shared and aggregation_policy != "authoritative_camera":
        raise SegmentAggregationError(f"duplicate cameras for stream {shared[0]}")
    authoritative = {
        stream: min(item.camera_id for item in samples)
        for stream, samples in by_stream.items()
    }

    # Retries of an identical source window must not count twice.
    selected = list(
        {
            (o.camera_id, o.lane_or_stream_id, o.captured_at): o
            for stream, samples in by_stream.items()
            for o in samples
            if o.camera_id == authoritative[stream]
        }.values()
    )
    streams = _by_stream(selected)
    stream_durations = {
        stream: sum(o.observation_duration_seconds for o in streams[stream])
        for stream in sorted(streams)
    }
    # Legacy occupancy extrapolation remains explicitly estimated.
    volume = {
        category: _total(
            _hourly_rate(
                streams[stream],
                category,
                duration,
                already_hourly=semantics == {"vehicles_per_hour"},
            )
            for stream, duration in stream_durations.items()
        )
        for category in VEHICLE_CATEGORIES
    }
    # A live frame is a point-in-time occupancy sample. Average samples per
    # stream for display, but preserve the occupancy semantics downstream.
    counts = {
        category: _total(
            _total(o.raw_detected_count[category] for o in samples) / len(samples)
            for samples in streams.values()
        )
        if semantics == {"snapshot_occupancy"}
        else _total(o.raw_detected_count[category] for o in selected)
        for category in VEHICLE_CATEGORIES
    }
    return SegmentAggregation(
        road_segment_id=next(iter(segment_ids)),
        period_start=period_start,
        period_end=period_end,
        raw_counts=counts,
        source_cameras=tuple(sorted({item.camera_id for item in selected})),
        source_streams=tuple(sorted({item.lane_or_stream_id for item in selected})),
        observation_count=len(selected),
        aggregation_policy=aggregation_policy,
        observation_duration_seconds=max(stream_durations.values()),
        vehicle_count_semantics=next(iter(semantics)),
        volume_per_hour=volume,
        stream_durations_seconds=stream_durations,
        observed_at=max(o.captured_at for o in selected),
    )


def _hourly_rate(
    samples: list[SegmentTrafficObservation],
    category: str,
    duration: float,
    *,
    already_hourly: bool,
) -> float:
    if already_hourly:
        return (
            sum(
                o.raw_detected_count[category] * o.observation_duration_seconds
                for o in samples
            )
            / duration
        )
    return sum(o.raw_detected_count[category] for o in samples) * 3600 / duration
