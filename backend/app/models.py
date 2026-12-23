"""Every table, so Alembic sees the full metadata."""

from app.cameras.model import Camera
from app.emissions.model import (
    Emission,
    EmissionAggregate,
    SegmentEmission,
    SegmentTrafficObservationRecord,
)
from app.segments.model import CameraRoadSegment, RoadSegment

__all__ = [
    "Camera",
    "CameraRoadSegment",
    "Emission",
    "EmissionAggregate",
    "RoadSegment",
    "SegmentEmission",
    "SegmentTrafficObservationRecord",
]
