"""Pydantic response schemas for road segment endpoints."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class PopulationPrimary(BaseModel):
    district_name: str | None = None
    population: int | None = None
    method: str | None = None


class PopulationIntersecting(BaseModel):
    district_name: str
    population: int | None = None
    overlap_share: float | None = None


class PopulationContext(BaseModel):
    primary: PopulationPrimary | None = None
    intersecting: list[PopulationIntersecting] = Field(default_factory=list)
    buffer_distance_m: float | None = None
    source: str | None = None
    calculated_at: str | None = None


class GeoJSONLineString(BaseModel):
    type: Literal["LineString"] = "LineString"
    coordinates: list[list[float]]


class SegmentProperties(BaseModel):
    segment_id: str
    name: str
    length_km: float
    pollutant_totals: dict[str, float] | None = None
    volume_per_hour: dict[str, float] | None = None
    total_emission_g_h: float | None = None
    freshness_status: str = "unknown"
    data_age_seconds: float | None = None
    vehicle_count_semantics: str = "unknown"
    source_cameras: list[str] = Field(default_factory=list)
    population: int | None = None
    population_district: str | None = None
    population_context: PopulationContext | None = None
    period_start: str | None = None
    period_end: str | None = None
    observed_at: str | None = None
    calculated_at: str | None = None
    source_streams: list[str] = Field(default_factory=list)
    aggregation_policy: str | None = None
    source_observation_count: int | None = None
    volume_status: str = "unavailable"
    calculation_version: int | None = None
    data_status: Literal["observed", "estimated", "unavailable"] = "unavailable"
    borrowed_from: str | None = None
    is_static: bool = False
    is_interpolated: bool = False


class SegmentFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    geometry: GeoJSONLineString
    properties: SegmentProperties


class SegmentFeatureCollection(BaseModel):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[SegmentFeature]


class SegmentDiagnosticsResponse(BaseModel):
    total_segments: int
    segments_with_active_mappings: int
    segments_with_recent_observations: int
    segments_with_current_calculations: int
    segments_without_camera_coverage: list[str]
    cameras_without_mappings: list[str]
    cameras_with_stale_mappings: list[str]
    latest_observation_time_per_segment: dict[str, datetime | None]
    latest_calculation_time_per_segment: dict[str, datetime | None]
