import uuid
from datetime import datetime

from geoalchemy2 import Geometry
from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.cameras.model import Camera
from app.core.database import Base


class RoadSegment(Base):
    __tablename__ = "road_segments"
    __table_args__ = (
        Index("ix_road_segments_geometry_gist", "geometry", postgresql_using="gist"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    road_segment_id: Mapped[str] = mapped_column(
        String(100), nullable=False, unique=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    geometry: Mapped[Geometry] = mapped_column(
        Geometry("LINESTRING", srid=4326), nullable=False
    )
    length_km: Mapped[float] = mapped_column(Float, nullable=False)
    bus_stop_accessibility: Mapped[float | None] = mapped_column(Float, nullable=True)
    activity_density: Mapped[float | None] = mapped_column(Float, nullable=True)
    population: Mapped[float | None] = mapped_column(Float, nullable=True)
    spatial_metadata: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class CameraRoadSegment(Base):
    __tablename__ = "camera_road_segments"
    __table_args__ = (
        UniqueConstraint(
            "camera_id",
            "road_segment_id",
            "lane_or_stream_id",
            "valid_from",
            name="uq_camera_road_segment_stream_period",
        ),
        Index("ix_camera_road_segments_camera_active", "camera_id", "is_active"),
        Index("ix_camera_road_segments_road_segment_id", "road_segment_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    camera_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(Camera.id, ondelete="CASCADE"), nullable=False
    )
    road_segment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(RoadSegment.id, ondelete="CASCADE"),
        nullable=False,
    )
    lane_or_stream_id: Mapped[str] = mapped_column(String(100), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    valid_from: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    valid_to: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
