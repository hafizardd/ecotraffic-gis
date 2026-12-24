import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.cameras.model import Camera
from app.core.database import Base
from app.segments.model import RoadSegment


class Emission(Base):
    __tablename__ = "emissions"
    __table_args__ = (
        # Composite index - speeds up "last N rows for camera X" queries
        # and "most recent row per camera" queries
        Index("ix_emissions_camera_id_timestamp", "camera_id", "timestamp"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    camera_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(Camera.id, ondelete="CASCADE"),
        nullable=False,
    )
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        comment="UTC time when the detection cycle ran - set explicitly by worker",
    )

    # --- Vehicle counts ---
    car: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    motorcycle: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    bus: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    truck: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    # --- Calculated pollutant emissions ---
    total_tsp_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_tsp_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_nox_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_nox_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_so2_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_so2_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_hc_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_hc_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_co_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_co_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_co2_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_co2_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_ch4_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_ch4_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_n2o_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_n2o_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)

    # --- Performance tracking ---
    cycle_duration_s: Mapped[float] = mapped_column(
        Float,
        nullable=False,
        comment="How long the detection cycle took in seconds",
    )

    def __repr__(self) -> str:
        return (
            f"<Emission camera={self.camera_id} "
            f"ts={self.timestamp} "
            f"co2={self.total_co2_g_per_min}g/min "
            f"nox={self.total_nox_g_per_min}g/min>"
        )


class EmissionAggregate(Base):
    """One semantically averaged emission snapshot per camera time window."""

    __tablename__ = "emission_aggregates"
    __table_args__ = (
        UniqueConstraint(
            "camera_id",
            "period_start",
            name="uq_emission_aggregates_camera_period_start",
        ),
        Index("ix_emission_aggregates_camera_period_end", "camera_id", "period_end"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    camera_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(Camera.id, ondelete="CASCADE"),
        nullable=False,
    )
    period_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    period_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    last_captured_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    sample_count: Mapped[int] = mapped_column(Integer, nullable=False)
    aggregation_method: Mapped[str] = mapped_column(String(100), nullable=False)
    vehicle_count_semantics: Mapped[str] = mapped_column(String(100), nullable=False)

    car: Mapped[float] = mapped_column(Float, nullable=False)
    motorcycle: Mapped[float] = mapped_column(Float, nullable=False)
    bus: Mapped[float] = mapped_column(Float, nullable=False)
    truck: Mapped[float] = mapped_column(Float, nullable=False)

    total_tsp_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_tsp_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_nox_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_nox_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_so2_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_so2_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_hc_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_hc_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_co_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_co_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_co2_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_co2_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_ch4_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_ch4_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)
    total_n2o_g_per_min: Mapped[float] = mapped_column(Float, nullable=False)
    total_n2o_kg_per_hr: Mapped[float] = mapped_column(Float, nullable=False)

    mean_frame_acquisition_latency_s: Mapped[float] = mapped_column(
        Float, nullable=False
    )
    mean_queue_wait_s: Mapped[float] = mapped_column(Float, nullable=False)
    mean_inference_latency_s: Mapped[float] = mapped_column(Float, nullable=False)
    cycle_duration_s: Mapped[float] = mapped_column(Float, nullable=False)

    @property
    def timestamp(self) -> datetime:
        """Compatibility timestamp for the existing emission-history schema."""
        return self.last_captured_at


class SegmentTrafficObservationRecord(Base):
    __tablename__ = "segment_traffic_observations"
    __table_args__ = (
        Index(
            "ix_segment_traffic_observations_segment_period",
            "road_segment_id",
            "captured_at",
        ),
        Index(
            "ix_segment_traffic_observations_interval_segment_captured",
            "road_segment_id",
            "captured_at",
            postgresql_where=text("vehicle_count_semantics = 'interval_count'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    road_segment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(RoadSegment.id, ondelete="CASCADE"),
        nullable=False,
    )
    camera_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(Camera.id, ondelete="CASCADE"), nullable=False
    )
    camera_identifier: Mapped[str] = mapped_column(String(100), nullable=False)
    lane_or_stream_id: Mapped[str] = mapped_column(String(100), nullable=False)
    captured_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    observation_duration_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    vehicle_count_semantics: Mapped[str] = mapped_column(String(40), nullable=False)
    raw_detected_count: Mapped[dict] = mapped_column(JSONB, nullable=False)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )


class SegmentEmission(Base):
    """One calculated segment window.

    ``ahp_metadata`` is the operational metadata bag (source mode, calculation
    metadata, ...) consumed by analytics and the worker.
    """

    __tablename__ = "segment_emissions"
    __table_args__ = (
        UniqueConstraint(
            "road_segment_id",
            "period_start",
            "calculation_version",
            name="uq_segment_emission_period_version",
        ),
        # The latest fact of a segment is the first entry. Reads by period_start use
        # the unique constraint above, which Postgres also scans backwards.
        Index(
            "ix_segment_emissions_latest",
            "road_segment_id",
            text("period_end DESC"),
            text("calculation_version DESC"),
            text("calculated_at DESC"),
        ),
        Index(
            "ix_segment_emissions_live_period_start",
            "road_segment_id",
            text("period_start DESC"),
            text("calculation_version DESC"),
            postgresql_where=text("(ahp_metadata->>'source_mode') = 'LIVE'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    road_segment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(RoadSegment.id, ondelete="CASCADE"),
        nullable=False,
    )
    period_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    period_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    calculated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    calculation_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    observation_duration_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    aggregation_policy: Mapped[str] = mapped_column(String(50), nullable=False)
    source_cameras: Mapped[list] = mapped_column(JSONB, nullable=False)
    source_streams: Mapped[list] = mapped_column(JSONB, nullable=False)
    source_observation_count: Mapped[int] = mapped_column(Integer, nullable=False)
    vehicle_count_semantics: Mapped[str] = mapped_column(
        String(40), nullable=False, default="unknown"
    )
    raw_counts: Mapped[dict] = mapped_column(JSONB, nullable=False)
    volume_per_hour: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    vkt_km_h: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    pollutant_totals_g_h: Mapped[dict] = mapped_column(JSONB, nullable=False)
    category_pollutant_breakdown_g_h: Mapped[dict] = mapped_column(
        JSONB, nullable=False
    )
    ahp_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False)
