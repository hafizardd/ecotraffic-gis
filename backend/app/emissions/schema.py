import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel


class EmissionRow(BaseModel):
    """Single emission record - one detection cycle."""

    id: uuid.UUID
    timestamp: datetime
    car: float
    motorcycle: float
    bus: float
    truck: float
    total_tsp_g_per_min: float
    total_tsp_kg_per_hr: float
    total_nox_g_per_min: float
    total_nox_kg_per_hr: float
    total_so2_g_per_min: float
    total_so2_kg_per_hr: float
    total_hc_g_per_min: float
    total_hc_kg_per_hr: float
    total_co_g_per_min: float
    total_co_kg_per_hr: float
    total_co2_g_per_min: float
    total_co2_kg_per_hr: float
    total_ch4_g_per_min: float
    total_ch4_kg_per_hr: float
    total_n2o_g_per_min: float
    total_n2o_kg_per_hr: float
    total_co2eq_g_per_min: float
    total_co2eq_kg_per_hr: float

    cycle_duration_s: float

    model_config = {"from_attributes": True}


class CameraEmissionsResponse(BaseModel):
    """Response for GET /api/cameras/{camera_id}/emissions."""

    camera_id: str
    total_records: int
    emissions: list[EmissionRow]


class VehicleSummary(BaseModel):
    """Aggregated mean snapshot counts across all cameras."""

    car: float
    motorcycle: float
    bus: float
    truck: float


class EmissionSummaryResponse(BaseModel):
    """Response for GET /api/emissions/summary - city-wide totals."""

    total_cameras_active: int
    total_tsp_g_per_min: float
    total_tsp_kg_per_hr: float
    total_nox_g_per_min: float
    total_nox_kg_per_hr: float
    total_so2_g_per_min: float
    total_so2_kg_per_hr: float
    total_hc_g_per_min: float
    total_hc_kg_per_hr: float
    total_co_g_per_min: float
    total_co_kg_per_hr: float
    total_co2_g_per_min: float
    total_co2_kg_per_hr: float
    total_ch4_g_per_min: float
    total_ch4_kg_per_hr: float
    total_n2o_g_per_min: float
    total_n2o_kg_per_hr: float
    total_co2eq_g_per_min: float
    total_co2eq_kg_per_hr: float
    by_vehicle: VehicleSummary
    last_updated: datetime | None
    active_cameras: int = 0
    live_cameras: int = 0
    historical_cameras: int = 0
    fresh_camera_states: int = 0
    stale_camera_states: int = 0
    latest_observation_at: datetime | None = None
    latest_processing_at: datetime | None = None
    source: str = "emission_aggregates"
    freshness_status: str = "unknown"


class SegmentEmissionResponse(BaseModel):
    road_segment_id: str
    name: str
    length_km: float
    period_start: datetime | None
    period_end: datetime | None
    calculated_at: datetime | None
    raw_counts: dict[str, Any] | None
    volume_per_hour: dict[str, Any] | None
    vkt_km_h: dict[str, Any] | None
    pollutant_totals_g_h: dict[str, Any] | None
    category_pollutant_breakdown_g_h: dict[str, Any] | None
    provenance: dict[str, Any]
    volume_status: str = "calculated"
    vehicle_count_semantics: str = "interval_count"
    freshness_status: str = "unknown"
    population: int | None = None
    population_district: str | None = None
    population_context: dict[str, Any] | None = None
    data_status: str = "observed"
    borrowed_from: str | None = None
    is_static: bool = False
    is_interpolated: bool = False


class SegmentEmissionMapItem(BaseModel):
    road_segment_id: str
    total_emission: float | None
    calculated_at: datetime | None = None
    observed_at: datetime | None = None
    data_age_seconds: int | None = None
    freshness_status: str = "unknown"
    vehicle_count_semantics: str = "unknown"
    source_cameras: list[str] = []
    data_status: str = "observed"
    borrowed_from: str | None = None
    is_static: bool = False
    is_interpolated: bool = False
