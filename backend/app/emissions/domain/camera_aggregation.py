import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any

from app.emissions.domain.fuel_model import calculate_emission

VEHICLE_TYPES = ("car", "motorcycle", "bus", "truck")
EMISSION_RATE_FIELDS = (
    "total_tsp_g_per_min",
    "total_tsp_kg_per_hr",
    "total_nox_g_per_min",
    "total_nox_kg_per_hr",
    "total_so2_g_per_min",
    "total_so2_kg_per_hr",
    "total_hc_g_per_min",
    "total_hc_kg_per_hr",
    "total_co_g_per_min",
    "total_co_kg_per_hr",
    "total_co2_g_per_min",
    "total_co2_kg_per_hr",
    "total_ch4_g_per_min",
    "total_ch4_kg_per_hr",
    "total_n2o_g_per_min",
    "total_n2o_kg_per_hr",
)


class LateEmissionObservation(ValueError):
    pass


def _require_aware(timestamp: datetime, field_name: str) -> None:
    if timestamp.tzinfo is None or timestamp.utcoffset() is None:
        raise ValueError(f"{field_name} must be timezone-aware")


@dataclass(frozen=True, slots=True)
class EmissionObservation:
    camera_id: str
    camera_database_id: str
    job_id: str
    captured_at: datetime
    vehicle_counts: Mapping[str, int | float]
    frame_acquisition_latency_s: float = 0.0
    queue_wait_s: float = 0.0
    inference_latency_s: float = 0.0
    cycle_duration_s: float = 0.0

    def __post_init__(self) -> None:
        _require_aware(self.captured_at, "captured_at")
        normalized_counts = {
            vehicle_type: float(self.vehicle_counts.get(vehicle_type, 0))
            for vehicle_type in VEHICLE_TYPES
        }
        for vehicle_type, count in normalized_counts.items():
            if not math.isfinite(count) or count < 0:
                raise ValueError(
                    f"vehicle count for {vehicle_type} must be finite and non-negative"
                )
        object.__setattr__(self, "vehicle_counts", normalized_counts)


@dataclass(frozen=True, slots=True)
class AggregatedEmission:
    camera_id: str
    camera_database_id: str
    period_start: datetime
    period_end: datetime
    last_captured_at: datetime
    sample_count: int
    mean_vehicle_counts: Mapping[str, float]
    emission: Mapping[str, float]
    mean_frame_acquisition_latency_s: float
    mean_queue_wait_s: float
    mean_inference_latency_s: float
    mean_cycle_duration_s: float

    def to_payload(self) -> dict[str, Any]:
        return {
            "camera_id": self.camera_id,
            "camera_database_id": self.camera_database_id,
            "period_start": self.period_start.isoformat(),
            "period_end": self.period_end.isoformat(),
            "last_captured_at": self.last_captured_at.isoformat(),
            "sample_count": self.sample_count,
            "aggregation_method": "arithmetic_mean_of_snapshot_counts",
            "calculation_mode": "live_occupancy_estimate",
            "vehicle_count_semantics": "mean_observed_snapshot_count",
            "vehicle_count": {
                vehicle_type: round(count, 3)
                for vehicle_type, count in self.mean_vehicle_counts.items()
            },
            "emission": dict(self.emission),
            "mean_frame_acquisition_latency_s": round(
                self.mean_frame_acquisition_latency_s,
                3,
            ),
            "mean_queue_wait_s": round(self.mean_queue_wait_s, 3),
            "mean_inference_latency_s": round(
                self.mean_inference_latency_s,
                3,
            ),
            "mean_cycle_duration_s": round(self.mean_cycle_duration_s, 3),
        }


@dataclass(frozen=True, slots=True)
class AggregationUpdate:
    current: AggregatedEmission
    completed: tuple[AggregatedEmission, ...]


@dataclass(frozen=True, slots=True)
class _Window:
    """Running sums for one camera and capture-time window."""

    camera_id: str
    camera_database_id: str
    period_start: datetime
    period_end: datetime
    last_captured_at: datetime
    sample_count: int
    vehicle_sums: Mapping[str, float]
    frame_acquisition_latency_sum_s: float
    queue_wait_sum_s: float
    inference_latency_sum_s: float
    cycle_duration_sum_s: float


@dataclass(frozen=True, slots=True)
class EmissionWindows:
    """Per-camera snapshots grouped into fixed capture-time windows."""

    window_seconds: int
    windows: Mapping[tuple[str, datetime], _Window] = field(default_factory=dict)
    last_finalized_start: Mapping[str, datetime] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.window_seconds <= 0:
            raise ValueError("window_seconds must be greater than zero")


def observe(
    state: EmissionWindows, observation: EmissionObservation
) -> tuple[EmissionWindows, AggregationUpdate]:
    """Add one snapshot, closing that camera's windows that ended before it."""
    start = _window_start(state.window_seconds, observation.captured_at)
    flushed, completed = _finalize(
        state,
        lambda window: (
            window.camera_id == observation.camera_id
            and window.period_end <= observation.captured_at
        ),
    )
    last_finalized = flushed.last_finalized_start.get(observation.camera_id)
    if last_finalized is not None and start <= last_finalized:
        raise LateEmissionObservation(
            f"camera {observation.camera_id} window {start.isoformat()} "
            "was already finalized"
        )
    key = (observation.camera_id, start)
    window = _add(
        flushed.windows.get(key)
        or _Window(
            camera_id=observation.camera_id,
            camera_database_id=observation.camera_database_id,
            period_start=start,
            period_end=start + timedelta(seconds=state.window_seconds),
            last_captured_at=observation.captured_at,
            sample_count=0,
            vehicle_sums=dict.fromkeys(VEHICLE_TYPES, 0.0),
            frame_acquisition_latency_sum_s=0.0,
            queue_wait_sum_s=0.0,
            inference_latency_sum_s=0.0,
            cycle_duration_sum_s=0.0,
        ),
        observation,
    )
    return (
        replace(flushed, windows={**flushed.windows, key: window}),
        AggregationUpdate(current=_aggregate(window), completed=completed),
    )


def flush_expired(
    state: EmissionWindows, watermark: datetime
) -> tuple[EmissionWindows, tuple[AggregatedEmission, ...]]:
    _require_aware(watermark, "watermark")
    return _finalize(state, lambda window: window.period_end <= watermark)


def flush_all(
    state: EmissionWindows,
) -> tuple[EmissionWindows, tuple[AggregatedEmission, ...]]:
    return _finalize(state, lambda window: True)


def preview(state: EmissionWindows, camera_id: str) -> AggregatedEmission | None:
    latest = max(
        (window for window in state.windows.values() if window.camera_id == camera_id),
        key=lambda window: window.period_start,
        default=None,
    )
    return _aggregate(latest) if latest else None


def _window_start(window_seconds: int, captured_at: datetime) -> datetime:
    _require_aware(captured_at, "captured_at")
    epoch_seconds = int(captured_at.timestamp())
    aligned_epoch = epoch_seconds - (epoch_seconds % window_seconds)
    return datetime.fromtimestamp(aligned_epoch, tz=UTC)


def _add(window: _Window, observation: EmissionObservation) -> _Window:
    return replace(
        window,
        last_captured_at=max(window.last_captured_at, observation.captured_at),
        sample_count=window.sample_count + 1,
        vehicle_sums={
            vehicle_type: window.vehicle_sums[vehicle_type]
            + observation.vehicle_counts[vehicle_type]
            for vehicle_type in VEHICLE_TYPES
        },
        frame_acquisition_latency_sum_s=window.frame_acquisition_latency_sum_s
        + observation.frame_acquisition_latency_s,
        queue_wait_sum_s=window.queue_wait_sum_s + observation.queue_wait_s,
        inference_latency_sum_s=window.inference_latency_sum_s
        + observation.inference_latency_s,
        cycle_duration_sum_s=window.cycle_duration_sum_s + observation.cycle_duration_s,
    )


def _aggregate(window: _Window) -> AggregatedEmission:
    mean_counts = {
        vehicle_type: window.vehicle_sums[vehicle_type] / window.sample_count
        for vehicle_type in VEHICLE_TYPES
    }
    calculated = calculate_emission(mean_counts)
    return AggregatedEmission(
        camera_id=window.camera_id,
        camera_database_id=window.camera_database_id,
        period_start=window.period_start,
        period_end=window.period_end,
        last_captured_at=window.last_captured_at,
        sample_count=window.sample_count,
        mean_vehicle_counts=mean_counts,
        emission={field: float(calculated[field]) for field in EMISSION_RATE_FIELDS},
        mean_frame_acquisition_latency_s=(
            window.frame_acquisition_latency_sum_s / window.sample_count
        ),
        mean_queue_wait_s=window.queue_wait_sum_s / window.sample_count,
        mean_inference_latency_s=window.inference_latency_sum_s / window.sample_count,
        mean_cycle_duration_s=window.cycle_duration_sum_s / window.sample_count,
    )


def _finalize(
    state: EmissionWindows, is_closed: Callable[[_Window], bool]
) -> tuple[EmissionWindows, tuple[AggregatedEmission, ...]]:
    closed = sorted(
        (window for window in state.windows.values() if is_closed(window)),
        key=lambda window: (window.period_start, window.camera_id),
    )
    return (
        replace(
            state,
            windows={
                key: window
                for key, window in state.windows.items()
                if not is_closed(window)
            },
            last_finalized_start={
                **state.last_finalized_start,
                **{window.camera_id: window.period_start for window in closed},
            },
        ),
        tuple(_aggregate(window) for window in closed),
    )
