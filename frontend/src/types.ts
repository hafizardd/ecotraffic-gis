import type {
  BangJoReply as ApiBangJoReply,
  CameraEmissionsResponse as ApiCameraEmissionsResponse,
  CameraFeature as ApiCameraFeature,
  CameraProperties as ApiCameraProperties,
  EmissionHistoryCursorResponse as ApiEmissionHistoryCursorResponse,
  EmissionHistoryRecord as ApiEmissionHistoryRecord,
  EmissionRow as ApiEmissionRow,
  EmissionTrendPoint as ApiEmissionTrendPoint,
  LatestSegmentEmissionsResponse as ApiLatestSegmentEmissionsResponse,
  PollutantCompositionItem as ApiPollutantCompositionItem,
  PopulationContext as ApiPopulationContext,
  RealtimeSegmentEmission as ApiRealtimeSegmentEmission,
  SegmentEmissionResponse as ApiSegmentEmissionResponse,
  SegmentProperties as ApiSegmentProperties,
  VehicleAnalyticsResponse as ApiVehicleAnalyticsResponse,
  VehicleRates as ApiVehicleRates,
} from "@/generated/api";

type PollutantKey = "tsp" | "co" | "nox" | "so2" | "hc" | "co2" | "ch4" | "n2o";
export type EmissionKey = PollutantKey | "co2eq";
type PollutantRates = Record<PollutantKey, number | null> & {
  co2eq?: number | null;
};
export type VehicleKey = "car" | "motorcycle" | "bus" | "truck";
export type VehicleRates = ApiVehicleRates;

type CameraProperties = Omit<
  ApiCameraProperties,
  "status" | "freshness_status" | "data_source"
> & {
  status: "active" | "degraded" | "offline";
  freshness_status: "fresh" | "aging" | "stale" | "unknown";
  data_source?: "LIVE" | "HISTORICAL" | "REPLAY";
};

export type CameraFeature = Omit<
  ApiCameraFeature,
  "type" | "geometry" | "properties"
> & {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: CameraProperties;
};

export type CameraFeatureCollection = {
  type: "FeatureCollection";
  features: CameraFeature[];
};

type EmissionMeasurementFields = Omit<ApiEmissionRow, "id" | "timestamp">;

export interface EmissionUpdate extends EmissionMeasurementFields {
  type?: "emission_update";
  camera_id: string;
  timestamp: string;
  captured_at?: string;
  updated_at?: string;
  period_start?: string;
  period_end?: string;
  sample_count?: number;
  aggregation_method?: "arithmetic_mean_of_snapshot_counts";
  vehicle_count_semantics?: "mean_observed_snapshot_count";
  freshness_status?: "fresh" | "aging" | "stale" | "unknown";
  data_age_seconds?: number | null;
  frame_acquisition_latency_s?: number;
  queue_wait_s?: number;
  inference_latency_s?: number;
  batch_wait_s?: number;
  batch_inference_latency_s?: number;
  batch_size?: number;
  aggregation_status?: "collecting" | "failed";
  aggregation_window_seconds?: number;
  aggregation_period_start?: string;
  aggregation_period_end?: string;
  aggregation_sample_count?: number;
  aggregation_latency_s?: number;
  job_id?: string;
  source_mode?:
    "LIVE" | "HISTORICAL" | "REPLAY" | "SYNTHETIC" | "SNAPSHOT_REAL";
  processed_at?: string;
  calculation_version?: string;
  source?: "tracking" | "snapshot";
  occupancy?: Record<string, number>;
  flow_exits?: Record<string, number>;
  instant_emission?: Record<string, number>;
}

export type CameraEmissionsResponse = ApiCameraEmissionsResponse;

type PopulationContext = ApiPopulationContext;

export interface SegmentFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: ApiSegmentProperties;
}

export interface SegmentFeatureCollection {
  type: "FeatureCollection";
  features: SegmentFeature[];
}

export type SegmentEmissionDetail = Omit<
  ApiSegmentEmissionResponse,
  | "volume_per_hour"
  | "vkt_km_h"
  | "pollutant_totals_g_h"
  | "volume_status"
  | "population_context"
  | "data_status"
> & {
  volume_per_hour: Record<string, number> | null;
  vkt_km_h: Record<string, number> | null;
  pollutant_totals_g_h: Record<string, number> | null;
  volume_status?: "calculated" | "estimated" | "unavailable";
  population_context?: PopulationContext | null;
  data_status?: "observed" | "estimated" | "unavailable";
};

// WS `segment_update` payload uses `pollutant_totals` (= `pollutant_totals_g_h` in REST detail).
// Map via SegmentPanel liveDetail mapper; do not rename without updating both.
interface SegmentUpdateData {
  emissions_kg_h?: PollutantRates;
  processed_at?: string;
  calculation_version?: number;
  total_emission_g_h?: number | null;
  volume_per_hour?: Record<string, number> | null;
  pollutant_totals?: Record<string, number> | null;
  calculated_at?: string;
  observed_at?: string | null;
  data_age_seconds?: number | null;
  freshness_status?: string;
  population?: number | null;
  population_district?: string | null;
  population_context?: PopulationContext | null;
}

export interface EmissionAnalyticsFilter {
  timeRange: "newest" | "1h" | "24h";
  from: string | null;
  to: string | null;
}

export interface AnalyticsQuery {
  from?: string;
  to?: string;
  newest?: boolean;
  segment_id?: string;
  corridor_id?: string;
  search?: string;
  quality_status?: "observed" | "estimated";
  source_mode?: string;
}

export type EmissionTrendPoint = ApiEmissionTrendPoint;
export type PollutantComposition = ApiPollutantCompositionItem;
export type RealtimeSegmentEmission = Omit<
  ApiRealtimeSegmentEmission,
  "emissions_kg_h"
> & {
  emissions_kg_h: PollutantRates;
};
export type EmissionHistoryRecord = Omit<
  ApiEmissionHistoryRecord,
  "emissions_kg_h"
> & {
  emissions_kg_h: PollutantRates;
};

export interface AnalyticsResponse<T> {
  from: string;
  to: string;
  data: T[];
}

export type EmissionHistoryCursorResponse = Omit<
  ApiEmissionHistoryCursorResponse,
  "data"
> & {
  data: EmissionHistoryRecord[];
};

export type LatestSegmentEmissionsResponse = Omit<
  ApiLatestSegmentEmissionsResponse,
  "segments" | "summary"
> & {
  segments: RealtimeSegmentEmission[];
  summary: Omit<
    ApiLatestSegmentEmissionsResponse["summary"],
    "emissions_kg_h"
  > & {
    emissions_kg_h: PollutantRates;
  };
};
export type VehicleAnalyticsResponse = ApiVehicleAnalyticsResponse;

export interface SegmentUpdate {
  type: "segment_update";
  segment_id: string;
  data: SegmentUpdateData;
}

export interface BangJoMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: { label: string; source?: string }[];
  contextLabel?: string;
  timestamp: string;
  /** Assistant turn that failed. */
  error?: boolean;
  /** Assistant turn the user stopped before it arrived; it has no content. */
  stopped?: boolean;
  /** Emission series to draw under the answer, over the 24 hours before it. */
  trendSeries?: EmissionKey[];
  /** What the camera saw when an answer about current traffic arrived. */
  seen?: VehiclesInView;
}

export interface VehiclesInView {
  counts: Record<VehicleKey, number>;
  total: number;
  timestamp: string;
}

export interface BangJoConversation {
  id: string;
  title: string;
  updatedAt: string;
  messages: BangJoMessage[];
}

export type BangJoReply = ApiBangJoReply;
