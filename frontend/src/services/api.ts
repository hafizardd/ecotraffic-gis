import { deriveWsUrl, normalizeBaseUrl } from "@/utils/apiConfig";
import {
  type BangJoChatFocus,
  type BangJoReply,
  type CameraEmissionsResponse,
  type CameraFeatureCollection,
  type SegmentEmissionDetail,
  type SegmentFeatureCollection,
  type AnalyticsQuery,
  type AnalyticsResponse,
  type EmissionHistoryCursorResponse,
  type EmissionHistoryDeleteResponse,
  type EmissionTrendPoint,
  type LatestSegmentEmissionsResponse,
  type PollutantComposition,
  type VehicleAnalyticsResponse,
} from "@/types";
import { observedFetch } from "./telemetry";

export { deriveWsUrl, normalizeBaseUrl };
export function getApiBase(): string {
  return normalizeBaseUrl(process.env.NEXT_PUBLIC_API_URL);
}
export function getWsUrl(): string {
  return deriveWsUrl(process.env.NEXT_PUBLIC_WS_URL, getApiBase());
}
export const API_BASE = getApiBase();
export const WS_URL = getWsUrl();

// The backend lets caches reuse a response for 15 s and show it for 60 s more
// while they fetch a new one (Cache-Control in backend/app/core/cache.py). Time
// spent in the edge cache (worker/index.ts) counts towards the same window.
const HTTP_CACHE_LIFETIME_MS = 75_000;
let revalidateUntil = 0;

/**
 * Call when analytics data changed: until every response cached before now has
 * expired, reads check with the backend instead of trusting the HTTP cache.
 */
export function expireAnalyticsHttpCache() {
  revalidateUntil = Date.now() + HTTP_CACHE_LIFETIME_MS;
}

/**
 * Read dashboard data through the edge cache when this build is deployed with it.
 * Only for paths the Worker caches; everything else goes straight to API_BASE.
 */
async function dashboardFetch(
  path: string,
  init: RequestInit,
): Promise<Response> {
  if (process.env.NEXT_PUBLIC_EDGE_CACHE === "true") {
    const response = await observedFetch(path, init);
    // Only the Worker sets this. Without it the Worker did not answer, for
    // example because its daily quota ran out, so ask the backend directly.
    if (response.headers.has("x-edge-cache")) {
      return response;
    }
  }
  return observedFetch(`${getApiBase()}${path}`, init);
}

async function readJson<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType && !contentType.includes("json")) {
    throw new Error(
      "Backend API tidak terjangkau (respons bukan JSON). Periksa konfigurasi NEXT_PUBLIC_API_URL.",
    );
  }
  return response.json() as Promise<T>;
}

export async function fetchCameras(
  signal?: AbortSignal,
): Promise<CameraFeatureCollection> {
  const response = await dashboardFetch("/api/cameras", { signal });

  if (!response.ok) {
    throw new Error(`Failed to fetch cameras: ${response.statusText}`);
  }

  return readJson<CameraFeatureCollection>(response);
}

export async function fetchSegmentsGeoJSON(
  signal?: AbortSignal,
): Promise<SegmentFeatureCollection> {
  const response = await dashboardFetch("/api/segments/geojson", {
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch segments: ${response.statusText}`);
  }
  return readJson<SegmentFeatureCollection>(response);
}

export async function fetchSegmentEmission(
  segmentId: string,
  signal?: AbortSignal,
): Promise<SegmentEmissionDetail> {
  const response = await dashboardFetch(
    `/api/emissions/${encodeURIComponent(segmentId)}`,
    { signal },
  );
  if (!response.ok) {
    throw new Error(`Failed to fetch segment emission: ${response.statusText}`);
  }
  return readJson<SegmentEmissionDetail>(response);
}

export async function fetchCameraEmissions(
  camera_id: string,
  limit: number = 1,
  signal?: AbortSignal,
): Promise<CameraEmissionsResponse> {
  const response = await dashboardFetch(
    `/api/cameras/${encodeURIComponent(camera_id)}/emissions?limit=${limit}`,
    { signal },
  );

  if (!response.ok) {
    throw new Error("Failed to fetch emissions");
  }

  return readJson<CameraEmissionsResponse>(response);
}

export async function fetchBangJoReply(
  message: string,
  focus: BangJoChatFocus,
  history: { role: string; content: string }[],
  language?: "id" | "en",
  signal?: AbortSignal,
): Promise<BangJoReply> {
  const response = await observedFetch(`${getApiBase()}/api/chat/bangjo`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      ...focus,
      history,
      language: language ?? "id",
    }),
  });
  if (!response.ok) {
    const body = await readJson<{ detail?: unknown }>(response).catch(() => ({
      detail: undefined,
    }));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : `Bang Jo tidak dapat dihubungi (${response.status}). Coba lagi.`,
    );
  }
  return readJson<BangJoReply>(response);
}

function analyticsPath(
  path: string,
  query: Partial<AnalyticsQuery> = {},
  extra: Record<string, string> = {},
) {
  const params = new URLSearchParams(extra);
  for (const [key, value] of Object.entries(query)) {
    if (value) {
      params.set(key, String(value));
    }
  }
  return `/api/analytics/emissions/${path}?${params}`;
}

async function analyticsFetch<T>(
  path: string,
  query: Partial<AnalyticsQuery>,
  signal?: AbortSignal,
  extra?: Record<string, string>,
): Promise<T> {
  const response = await dashboardFetch(analyticsPath(path, query, extra), {
    signal,
    cache: Date.now() < revalidateUntil ? "no-cache" : "default",
  }).catch((error: Error) => {
    if (signal?.aborted) {
      throw error;
    }
    throw new Error("Tidak dapat menghubungi backend analitik.");
  });
  if (!response.ok) {
    const body = await readJson<{ detail?: unknown }>(response).catch(() => ({
      detail: undefined,
    }));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : `Gagal memuat analitik (${response.status})`,
    );
  }
  return readJson<T>(response);
}

export const fetchEmissionTrend = (
  query: AnalyticsQuery,
  signal?: AbortSignal,
) =>
  analyticsFetch<AnalyticsResponse<EmissionTrendPoint> & { bucket: string }>(
    "trend",
    query,
    signal,
  );
export const fetchPollutantComposition = (
  query: AnalyticsQuery,
  signal?: AbortSignal,
) =>
  analyticsFetch<
    AnalyticsResponse<PollutantComposition> & { sample_count: number }
  >("composition", query, signal);
export const fetchLatestSegmentEmissions = (
  query: Partial<AnalyticsQuery> = {},
  signal?: AbortSignal,
) => analyticsFetch<LatestSegmentEmissionsResponse>("latest", query, signal);
export interface EmissionHistoryOptions {
  cursor?: string | null;
  pageSize?: number;
  order?: "asc" | "desc";
  signal?: AbortSignal;
}
export const fetchEmissionHistory = (
  query: Partial<AnalyticsQuery> = {},
  options: EmissionHistoryOptions = {},
) => {
  const { cursor, pageSize = 25, order = "desc", signal } = options;
  const extra: Record<string, string> = {
    page_size: String(pageSize),
    sort: "period_start",
    order,
  };
  if (cursor) {
    extra.cursor = cursor;
  }
  return analyticsFetch<EmissionHistoryCursorResponse>(
    "history",
    query,
    signal,
    extra,
  );
};

export interface DeleteEmissionHistoryOptions {
  page?: number;
  page_size?: number;
  sort?: string;
  order?: "asc" | "desc";
  scope?: "beyond" | "page";
  dry_run?: boolean;
}

export async function deleteEmissionHistory(
  query: AnalyticsQuery,
  options: DeleteEmissionHistoryOptions = {},
): Promise<EmissionHistoryDeleteResponse> {
  const {
    page = 1,
    page_size = 25,
    sort = "period_start",
    order = "desc",
    scope = "beyond",
    dry_run = false,
  } = options;
  const params = new URLSearchParams({
    page: String(page),
    page_size: String(page_size),
    sort,
    order,
    scope,
    dry_run: String(dry_run),
  });
  for (const [key, value] of Object.entries(query)) {
    if (value) {
      params.set(key, String(value));
    }
  }
  const response = await observedFetch(
    `${getApiBase()}/api/analytics/emissions/history?${params}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!response.ok) {
    const body = await readJson<{ detail?: unknown }>(response).catch(() => ({
      detail: undefined,
    }));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : `Gagal menghapus riwayat (${response.status})`,
    );
  }
  if (!dry_run) {
    expireAnalyticsHttpCache();
  }
  return readJson<EmissionHistoryDeleteResponse>(response);
}
export const fetchVehicleAnalytics = (
  query: AnalyticsQuery,
  signal?: AbortSignal,
) => analyticsFetch<VehicleAnalyticsResponse>("vehicles", query, signal);

export async function exportEmissionHistory(
  query: AnalyticsQuery,
  format: "csv" | "json",
): Promise<void> {
  const response = await observedFetch(
    `${getApiBase()}${analyticsPath("export", query, { format })}`,
    { cache: "no-store" },
  );
  if (!response.ok) {
    const body = await readJson<{ detail?: unknown }>(response).catch(() => ({
      detail: undefined,
    }));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : `Ekspor gagal (${response.status})`,
    );
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `emission-history.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
