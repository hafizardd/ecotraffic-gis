import type {
  AnalyticsQuery,
  EmissionAnalyticsFilter,
  EmissionTrendPoint,
  RealtimeSegmentEmission,
} from "@/types";
import { toWibParts } from "@/utils/wib";

export const ANALYTICS_RANGES: EmissionAnalyticsFilter["timeRange"][] = [
  "newest",
  "1h",
  "24h",
];

/** Reads the analytics filter from a URL query, ignoring invalid values. */
export function filterFromSearch(search: string): EmissionAnalyticsFilter {
  const params = new URLSearchParams(search);
  const timeRange =
    ANALYTICS_RANGES.find((range) => range === params.get("range")) ?? "newest";
  const from = params.get("from");
  const to = params.get("to");
  return from && to && Date.parse(from) < Date.parse(to)
    ? { timeRange, from, to }
    : { timeRange, from: null, to: null };
}

/** Writes the filter into a URL query, keeping the parameters it does not own. */
export function searchWithFilter(
  search: string,
  filter: EmissionAnalyticsFilter,
): string {
  const params = new URLSearchParams(search);
  const values = {
    range: filter.timeRange === "newest" ? null : filter.timeRange,
    from: filter.from,
    to: filter.to,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
  }
  return params.size ? `?${params}` : "";
}

/**
 * "Now" for a rolling range, on the whole minute. Facts cover closed one-minute
 * windows, so nothing is missed, and viewers in the same minute share one URL
 * that the backend and the browser can cache.
 */
export function analyticsAnchor(nowMs: number): string {
  return new Date(Math.floor(nowMs / 60000) * 60000).toISOString();
}

export function analyticsQuery(
  filter: EmissionAnalyticsFilter,
  now: string,
): AnalyticsQuery {
  const scope = { source_mode: "CSV_AND_LIVE" };
  if (filter.timeRange === "newest" && !filter.from && !filter.to) {
    return { ...scope, newest: true };
  }
  const to = filter.to ?? now;
  const from =
    filter.from ??
    new Date(
      Date.parse(to) - parseInt(filter.timeRange) * 3600000,
    ).toISOString();
  return { ...scope, from, to };
}

/**
 * Query parameters for GET /api/analytics/emissions/history (ACTIVE_LIVE cursor).
 * Keeps "Semua" parameter-free so the default view keeps hitting its canonical
 * edge-cached cursor URLs, while 1h/24h use the minute-aligned anchor.
 */
export function historyQuery(
  filter: EmissionAnalyticsFilter,
  now: string,
): AnalyticsQuery {
  if (filter.timeRange === "newest" && !filter.from && !filter.to) {
    return {};
  }
  const to = filter.to ?? now;
  const from =
    filter.from ??
    new Date(
      Date.parse(to) - parseInt(filter.timeRange) * 3600000,
    ).toISOString();
  return { from, to };
}

/**
 * Query parameters for GET /api/analytics/emissions/export matching the active
 * Riwayat filter. When a rolling range is loaded, pass its resolved `from`/`to`
 * bounds so the exported CSV matches the displayed table without minute drift.
 */
export function historyExportQuery(
  filter: EmissionAnalyticsFilter,
  now: string,
  loadedWindow?: { from?: string | null; to?: string | null },
): AnalyticsQuery {
  if (filter.timeRange === "newest" && !filter.from && !filter.to) {
    return { newest: true };
  }
  if (!filter.from && !filter.to && loadedWindow?.from && loadedWindow?.to) {
    return { from: loadedWindow.from, to: loadedWindow.to };
  }
  return historyQuery(filter, now);
}

/** Localized, filter-aware filename for Riwayat exports. */
export function historyExportFilename(
  filter: EmissionAnalyticsFilter,
  lang: "id" | "en",
  format: "csv" | "json" = "csv",
): string {
  const prefix = lang === "id" ? "riwayat-emisi" : "emission-history";
  if (filter.from && filter.to) {
    const start = toWibParts(filter.from).date;
    const end = toWibParts(filter.to).date;
    return `${prefix}-${start}_${end}.${format}`;
  }
  const suffixByRange: Record<
    EmissionAnalyticsFilter["timeRange"],
    { id: string; en: string }
  > = {
    newest: { id: "semua", en: "all" },
    "1h": { id: "1j", en: "1h" },
    "24h": { id: "24j", en: "24h" },
  };
  return `${prefix}-${suffixByRange[filter.timeRange][lang]}.${format}`;
}

export function isNewerSegment(
  incoming: Pick<RealtimeSegmentEmission, "observed_at" | "processed_at">,
  current?: Pick<RealtimeSegmentEmission, "observed_at" | "processed_at">,
): boolean {
  const observed = Date.parse(incoming.observed_at);
  const processed = Date.parse(incoming.processed_at);
  if (!Number.isFinite(observed) || !Number.isFinite(processed)) {
    return false;
  }
  if (!current) {
    return true;
  }
  const previous = Date.parse(current.observed_at);
  return (
    observed > previous ||
    (observed === previous && processed >= Date.parse(current.processed_at))
  );
}

export function analyticsLiveStatus(
  observedAt: string | null,
  staleAfter: number,
  source: string,
  now: number,
): "LIVE" | "STALE" | "HISTORICAL" | "NO DATA" {
  if (!observedAt || !Number.isFinite(Date.parse(observedAt))) {
    return "NO DATA";
  }
  if (source !== "LIVE") {
    return "HISTORICAL";
  }
  return Math.max(0, now - Date.parse(observedAt)) / 1000 <= staleAfter
    ? "LIVE"
    : "STALE";
}

export function pageWindow(current: number, total: number): (number | "gap")[] {
  if (total <= 7) {
    return Array.from({ length: Math.max(total, 1) }, (_, index) => index + 1);
  }
  const pages = [
    ...new Set(
      [
        1,
        total,
        current - 2,
        current - 1,
        current,
        current + 1,
        current + 2,
      ].filter((page) => page >= 1 && page <= total),
    ),
  ].sort((a, b) => a - b);
  const window: (number | "gap")[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) {
      window.push("gap");
    }
    window.push(page);
    previous = page;
  }
  return window;
}

export function clampPage(raw: string | number, totalPages: number): number {
  const parsed = typeof raw === "number" ? raw : parseInt(raw, 10);
  const candidate = Number.isFinite(parsed) ? Math.floor(parsed) : 1;
  return Math.min(Math.max(1, candidate), Math.max(1, totalPages));
}

export function numberDuplicateNames(names: string[]): string[] {
  const totals = new Map<string, number>();
  for (const name of names) {
    totals.set(name, (totals.get(name) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return names.map((name) => {
    if ((totals.get(name) ?? 0) <= 1) {
      return name;
    }
    const index = (seen.get(name) ?? 0) + 1;
    seen.set(name, index);
    return `${name} ${index}`;
  });
}

export function filterSelectOptions<T extends { label: string }>(
  options: T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return options;
  }
  return options.filter((option) =>
    option.label.toLowerCase().includes(needle),
  );
}

export function bucketMs(bucket: string | null | undefined): number {
  const match = /^(\d+)([mh])$/i.exec((bucket ?? "").trim());
  if (!match) {
    return 3600000;
  }
  const n = Number(match[1]);
  return match[2].toLowerCase() === "m" ? n * 60000 : n * 3600000;
}

export interface PeakSummary {
  peakTimestamp: string;
  peakValue: number;
  meanValue: number;
  deltaPercent: number | null;
  windowStart: string;
  windowEnd: string;
  bars: { timestamp: string; value: number; isPeak: boolean }[];
}

export function buildPeakSummary(
  points: Pick<EmissionTrendPoint, "timestamp" | "co2eq_kg_h">[],
  bucket: string | null | undefined,
): PeakSummary | null {
  const valid = points.flatMap((point) => {
    const time = Date.parse(point.timestamp);
    const value = point.co2eq_kg_h;
    return typeof value === "number" &&
      Number.isFinite(value) &&
      Number.isFinite(time)
      ? [{ timestamp: point.timestamp, time, value }]
      : [];
  });
  if (!valid.length) {
    return null;
  }
  let peakIndex = 0;
  for (let index = 1; index < valid.length; index += 1) {
    if (valid[index].value > valid[peakIndex].value) {
      peakIndex = index;
    }
  }
  const peak = valid[peakIndex];
  const meanValue =
    valid.reduce((sum, point) => sum + point.value, 0) / valid.length;
  const span = bucketMs(bucket);
  const maxBars = 24;
  let picked = valid;
  if (valid.length > maxBars) {
    const indexes = new Set<number>([peakIndex]);
    for (let index = 0; index < maxBars; index += 1) {
      indexes.add(Math.round((index * (valid.length - 1)) / (maxBars - 1)));
    }
    picked = [...indexes].sort((a, b) => a - b).map((index) => valid[index]);
  }
  return {
    peakTimestamp: peak.timestamp,
    peakValue: peak.value,
    meanValue,
    deltaPercent: meanValue > 0 ? (peak.value / meanValue - 1) * 100 : null,
    windowStart: peak.timestamp,
    windowEnd: new Date(peak.time + span).toISOString(),
    bars: picked.map((point) => ({
      timestamp: point.timestamp,
      value: point.value,
      isPeak: point === peak,
    })),
  };
}

export function needsLogScale(values: (number | null | undefined)[]): boolean {
  const positive = values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value) && value > 0,
  );
  if (positive.length < 2) {
    return false;
  }
  return Math.max(...positive) / Math.min(...positive) > 30;
}
