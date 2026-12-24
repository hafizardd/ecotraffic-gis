"""Pydantic response schemas for segment emission analytics."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class AnalyticsUnits(BaseModel):
    emissions: str
    volume_per_hour: str
    vkt_km_h: str


class VehicleUnits(BaseModel):
    volume_per_hour: str
    vkt_km_h: str


class PollutantRates(BaseModel):
    tsp: float | None = None
    co: float | None = None
    nox: float | None = None
    so2: float | None = None
    hc: float | None = None
    co2: float | None = None
    ch4: float | None = None
    n2o: float | None = None


class VehicleRates(BaseModel):
    car: float
    motorcycle: float
    bus: float
    truck: float


class NullableVehicleRates(BaseModel):
    car: float | None = None
    motorcycle: float | None = None
    bus: float | None = None
    truck: float | None = None


class AnalyticsEnvelope(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: datetime = Field(alias="from")
    to: datetime
    segment_id: str | None = None
    corridor_id: str | None = None
    search: str | None = None
    quality_status: str | None = None
    source_mode: str | None = None
    units: AnalyticsUnits
    aggregation: str
    excluded_source_modes: list[str]


class RealtimeSegmentEmission(BaseModel):
    id: str
    segment_id: str
    segment_name: str
    corridor_id: str
    corridor_name: str
    period_start: str
    period_end: str
    observed_at: str
    processed_at: str
    calculation_version: int
    source_mode: Literal[
        "CSV_HISTORY",
        "LIVE",
        "HISTORICAL",
        "SYNTHETIC",
        "REPLAY",
        "SNAPSHOT_REAL",
    ]
    vehicle_count_semantics: str
    calculation_mode: str
    quality_status: Literal["observed", "estimated"]
    freshness_seconds: float
    stale_after_seconds: int
    freshness_status: Literal["fresh", "stale"]
    emissions_kg_h: PollutantRates
    volume_per_hour: VehicleRates | None = None
    vkt_km_h: VehicleRates | None = None
    raw_counts: VehicleRates
    source_cameras: list[str]
    source_streams: list[str]
    source_observation_count: int | None = None
    observation_duration_seconds: float | None = None
    aggregation_policy: str | None = None
    category_pollutant_breakdown_g_h: dict[str, dict[str, float]] | None = None
    is_interpolated: bool = False
    interpolation_method: str | None = None
    calculation_metadata: dict[str, Any]
    units: AnalyticsUnits


class LatestEmissionsSummary(BaseModel):
    emissions_kg_h: PollutantRates
    segment_count: int
    estimated_segment_count: int
    freshness_seconds: float | None = None
    stale_after_seconds: int
    observed_at: str | None = None
    processed_at: str | None = None
    source_mode: Literal["CSV_HISTORY", "LIVE", "HISTORICAL"]


class LatestSegmentEmissionsResponse(BaseModel):
    timestamp: datetime
    segments: list[RealtimeSegmentEmission]
    units: AnalyticsUnits
    summary: LatestEmissionsSummary


class EmissionTrendPoint(BaseModel):
    timestamp: datetime
    tsp_kg_h: float | None = None
    co_kg_h: float | None = None
    nox_kg_h: float | None = None
    so2_kg_h: float | None = None
    hc_kg_h: float | None = None
    co2_kg_h: float | None = None
    ch4_kg_h: float | None = None
    n2o_kg_h: float | None = None
    segment_count: int
    sample_count: int
    estimated_sample_count: int


class EmissionTrendResponse(AnalyticsEnvelope):
    bucket: str
    data: list[EmissionTrendPoint]


class PollutantCompositionItem(BaseModel):
    pollutant: str
    key: Literal["tsp", "co", "nox", "so2", "hc", "co2", "ch4", "n2o"]
    kg_h: float | None = None


class EmissionCompositionResponse(AnalyticsEnvelope):
    sample_count: int
    estimated_sample_count: int
    data: list[PollutantCompositionItem]


class VehicleCompositionSlice(BaseModel):
    key: Literal["car", "motorcycle", "bus", "truck"]
    vehicles_per_hour: float | None = None
    share: float | None = None


class VehicleRankingRow(BaseModel):
    rank: int
    segment_id: str
    segment_name: str
    corridor_name: str
    car: float | None = None
    motorcycle: float | None = None
    bus: float | None = None
    truck: float | None = None
    total_veh_h: float | None = None
    sample_count: int
    estimated_sample_count: int


class VehicleSeriesPoint(BaseModel):
    timestamp: datetime
    car_veh_h: float | None = None
    motorcycle_veh_h: float | None = None
    bus_veh_h: float | None = None
    truck_veh_h: float | None = None
    segment_count: int


class VehicleAnalyticsResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: datetime = Field(alias="from")
    to: datetime
    segment_id: str | None = None
    corridor_id: str | None = None
    search: str | None = None
    quality_status: str | None = None
    source_mode: str | None = None
    aggregation: str
    excluded_source_modes: list[str]
    bucket: str
    units: VehicleUnits
    totals: NullableVehicleRates
    total_vehicles_per_hour: float | None = None
    vkt: NullableVehicleRates
    total_vkt_km_h: float | None = None
    composition: list[VehicleCompositionSlice]
    ranking: list[VehicleRankingRow]
    series: list[VehicleSeriesPoint]
    sample_count: int
    estimated_sample_count: int


class HistoryRecordDetail(BaseModel):
    calculation_version: int
    calculation_mode: str
    vkt_km_h: VehicleRates | None = None
    source_cameras: list[str]
    source_streams: list[str]
    source_observation_count: int | None = None
    observation_duration_seconds: float | None = None


class EmissionHistoryRecord(BaseModel):
    id: str
    period_start: str
    period_end: str
    observed_at: str
    processed_at: str
    segment_id: str
    segment_name: str
    corridor_id: str
    corridor_name: str
    source_mode: Literal[
        "CSV_HISTORY",
        "LIVE",
        "HISTORICAL",
        "SYNTHETIC",
        "REPLAY",
        "SNAPSHOT_REAL",
    ]
    quality_status: Literal["observed", "estimated"]
    freshness_status: Literal["fresh", "stale"]
    vehicle_count_semantics: str
    is_interpolated: bool
    interpolation_method: str | None = None
    emissions_kg_h: PollutantRates
    total_emissions_kg_h: float | None = None
    volume_per_hour: VehicleRates | None = None
    total_vehicles_per_hour: float | None = None
    units: AnalyticsUnits
    detail: HistoryRecordDetail


class EmissionHistoryCursorResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: datetime | None = Field(default=None, alias="from")
    to: datetime | None = None
    segment_id: str | None = None
    corridor_id: str | None = None
    search: str | None = None
    quality_status: str | None = None
    source_mode: str | None = None
    units: AnalyticsUnits
    aggregation: str
    excluded_source_modes: list[str]
    page_size: int
    sort: str
    order: Literal["asc", "desc"]
    next_cursor: str | None = None
    has_more: bool
    data: list[EmissionHistoryRecord]


class EmissionHistoryPageResponse(AnalyticsEnvelope):
    page: int
    page_size: int
    total: int
    sort: str
    order: Literal["asc", "desc"]
    data: list[EmissionHistoryRecord]


class EmissionHistoryDeleteResponse(BaseModel):
    deleted: int | None = None
    matched: int | None = None
    truncated: bool
