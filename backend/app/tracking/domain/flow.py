"""Vehicle counts derived from tracked boxes, as steps over immutable state."""

from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime

VEHICLE_TYPES = ("car", "motorcycle", "bus", "truck")


def occupancy_counts(tracks: list[dict]) -> dict[str, int]:
    """Count unique tracked vehicles currently inside the configured ROI."""
    inside = [track for track in tracks if track.get("inside_roi")]
    return {
        vehicle_type: len(
            {
                int(track["id"])
                for track in inside
                if track.get("cls") == vehicle_type and track.get("id") is not None
            }
        )
        + sum(
            track.get("cls") == vehicle_type and track.get("id") is None
            for track in inside
        )
        for vehicle_type in VEHICLE_TYPES
    }


@dataclass(frozen=True, slots=True)
class _Track:
    cls: str
    frames: int = 0
    inside: bool = False
    missing: int = 0
    counted: bool = False


@dataclass(frozen=True, slots=True)
class FlowState:
    """What is remembered about each track between frames."""

    min_frames: int = 3
    exit_frames: int = 5
    tracks: Mapping[int, _Track] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.min_frames <= 0 or self.exit_frames <= 0:
            raise ValueError("flow frame thresholds must be greater than zero")

    @property
    def retention_frames(self) -> int:
        return max(300, self.exit_frames * 60)


def count_exits(
    state: FlowState, tracks: list[dict]
) -> tuple[FlowState, dict[str, int]]:
    """Count vehicles leaving the ROI once, tolerating short tracker gaps."""
    # Reversed, so the first box wins when a frame repeats an ID.
    boxes = {
        int(track["id"]): track
        for track in reversed(tracks)
        if track.get("id") is not None and track.get("cls") in VEHICLE_TYPES
    }
    steps = {
        **{
            track_id: _step_missing(state, track)
            for track_id, track in state.tracks.items()
            if track_id not in boxes
        },
        **{
            track_id: _step_seen(state, state.tracks.get(track_id), box)
            for track_id, box in boxes.items()
        },
    }
    return (
        replace(
            state,
            tracks={
                track_id: track
                for track_id, (track, _) in steps.items()
                if track.missing < state.retention_frames
            },
        ),
        {
            vehicle_type: sum(
                exited and track.cls == vehicle_type for track, exited in steps.values()
            )
            for vehicle_type in VEHICLE_TYPES
        },
    )


def _step_seen(
    state: FlowState, known: _Track | None, box: dict
) -> tuple[_Track, bool]:
    track = known or _Track(cls=box["cls"])
    inside = bool(box.get("inside_roi"))
    exited = (
        track.inside
        and not inside
        and not track.counted
        and track.frames >= state.min_frames
    )
    return (
        _Track(
            cls=box["cls"],
            frames=track.frames + inside,
            inside=inside,
            counted=track.counted or exited,
        ),
        exited,
    )


def _step_missing(state: FlowState, track: _Track) -> tuple[_Track, bool]:
    missing = track.missing + 1
    exited = (
        track.inside
        and not track.counted
        and missing >= state.exit_frames
        and track.frames >= state.min_frames
    )
    return (
        replace(
            track,
            missing=missing,
            inside=track.inside and not exited,
            counted=track.counted or exited,
        ),
        exited,
    )


CompletedFlow = tuple[dict[str, int], float, datetime]


@dataclass(frozen=True, slots=True)
class FlowWindow:
    """Exit deltas over measured, uninterrupted observation time.

    A capture/inference gap discards the partial window. It must never appear
    as a zero-traffic interval. Track identity lives independently of windows.
    """

    seconds: float = 60
    max_gap_seconds: float = 5
    start: datetime | None = None
    last_seen: datetime | None = None
    counts: Mapping[str, int] = field(
        default_factory=lambda: dict.fromkeys(VEHICLE_TYPES, 0)
    )

    def __post_init__(self) -> None:
        if self.seconds <= 0 or self.max_gap_seconds <= 0:
            raise ValueError("window and gap must be positive")


def add_exits(
    window: FlowWindow, exits: Mapping[str, int], captured_at: datetime
) -> tuple[FlowWindow, CompletedFlow | None]:
    restarted = FlowWindow(
        window.seconds, window.max_gap_seconds, start=captured_at, last_seen=captured_at
    )
    if (
        window.start is None
        or window.last_seen is None
        or not 0
        <= (captured_at - window.last_seen).total_seconds()
        <= window.max_gap_seconds
    ):
        return restarted, None
    counts = {
        category: window.counts[category] + exits.get(category, 0)
        for category in VEHICLE_TYPES
    }
    duration = (captured_at - window.start).total_seconds()
    if duration < window.seconds:
        return replace(window, last_seen=captured_at, counts=counts), None
    return restarted, (counts, duration, captured_at)
