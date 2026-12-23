import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from geoalchemy2 import Geometry
from sqlalchemy import Boolean, DateTime, Index, Integer, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.emission import Emission


class Camera(Base):
    __tablename__ = "cameras"
    __table_args__ = (
        UniqueConstraint("camera_id", name="uq_cameras_camera_id"),
        Index("ix_cameras_next_sample_at", "next_sample_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    name: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
        comment="Human-readable name for the camera",
    )

    camera_id: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
        comment="Unique slug used in URLs and code, e.g. atcs_urip_sumoharjo",
    )
    stream_url: Mapped[str] = mapped_column(
        String(500),
        nullable=False,
        comment="Full HLS .m3u8 stream URL",
    )
    referer: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
        comment="HTTP Referer header required by the CCTV portal",
    )
    location: Mapped[Geometry] = mapped_column(
        Geometry("POINT", srid=4326),
        nullable=False,
        comment="PostGIS point - POINT(longitude latitude) in WGS84",
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
        comment="Set False to disable without deleting emission history",
    )
    data_source: Mapped[str] = mapped_column(
        String(20), nullable=False, default="HISTORICAL", server_default="HISTORICAL"
    )
    priority: Mapped[str] = mapped_column(
        String(10),
        default="medium",
        server_default="medium",
        nullable=False,
        comment="Processing tier: high, medium, or low",
    )
    sampling_interval_seconds: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
        comment="Optional per-camera sampling interval; null uses the priority default",
    )
    next_sample_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="Next time the scheduler may enqueue camera processing",
    )
    last_sample_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="Most recent frame-capture attempt",
    )
    last_success_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="Most recent successful frame capture",
    )
    last_error_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="Most recent failed frame-capture attempt",
    )
    failure_count: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        nullable=False,
        comment="Consecutive frame-capture failures",
    )
    status: Mapped[str] = mapped_column(
        String(16),
        default="active",
        server_default="active",
        nullable=False,
        comment="Capture health: active, degraded, or offline",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    # Relationship - one camera has many emission rows
    emissions: Mapped[list["Emission"]] = relationship(
        "Emission",
        back_populates="camera",
        cascade="all, delete-orphan",
        lazy="noload",  # never auto-load emissions when querying cameras
    )

    def __repr__(self) -> str:
        return f"<Camera {self.camera_id}>"
