"""Labeled borrowed estimates for road segments with no observation of their own.

The 54 non-LIVE cameras cover a subset of the road network; the remaining
corridors have no camera and therefore no measured fact. Rather than show them as
empty, the map, the segment panel and Bang Jo borrow the nearest observed
segment's latest static fact and mark it ``data_status = "estimated"`` with the
source segment id, so an estimate is never presented as a measurement.

Borrowing is read-only: it never writes a ``segment_emissions`` row.
"""

from dataclasses import dataclass

from app.emissions.model import SegmentEmission

# Modes that represent a static, non-live profile.
STATIC_MODES = frozenset({"REPLAY", "SNAPSHOT_REAL"})

OBSERVED = "observed"
ESTIMATED = "estimated"
UNAVAILABLE = "unavailable"


def source_mode_of(emission: SegmentEmission) -> str:
    """Mirror :func:`serialize_model`'s source-mode resolution for one row."""
    metadata = emission.ahp_metadata or {}
    return (
        metadata.get("source_mode")
        or (
            "SYNTHETIC"
            if metadata.get("data_source") == "HISTORICAL"
            else metadata.get("data_source")
        )
        or "HISTORICAL"
    )


def is_interpolated_of(emission: SegmentEmission) -> bool:
    metadata = (emission.ahp_metadata or {}).get("calculation_metadata") or {}
    return bool(metadata.get("is_interpolated"))


@dataclass(frozen=True, slots=True)
class DisplayFact:
    """One segment's map/panel fact, measured or borrowed."""

    emission: SegmentEmission | None
    data_status: str
    borrowed_from: str | None = None

    @property
    def source_mode(self) -> str | None:
        return source_mode_of(self.emission) if self.emission is not None else None

    @property
    def is_static(self) -> bool:
        return self.source_mode in STATIC_MODES

    @property
    def is_interpolated(self) -> bool:
        return is_interpolated_of(self.emission) if self.emission is not None else False
