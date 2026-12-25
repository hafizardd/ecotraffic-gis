import {
  EMISSION_SERIES_DEFINITIONS,
  ORDERED_EMISSIONS,
} from "@/constants/emissions";
import type { EmissionKey, EmissionTrendPoint } from "@/types";
import { needsLogScale } from "@/utils/emissionAnalytics";

export const DEFAULT_TREND_SERIES: EmissionKey[] = ["co", "nox", "tsp", "hc"];

export const TREND_SERIES_ITEMS = ORDERED_EMISSIONS.map((item) => ({
  key: item.key,
  label: item.label,
  color: `var(--c-${item.key})`,
}));

export const TREND_CHART_CONFIG = {
  initialDimension: { width: 800, height: 320 },
  margin: { top: 8, right: 8, bottom: 0, left: 0 },
  activeDot: { r: 4 },
  linearDomain: [0, "auto"] as [number, "auto"],
};

function trendValue(
  point: EmissionTrendPoint | undefined,
  key: EmissionKey,
): number | null {
  if (!point) {
    return null;
  }
  return point[`${key}_kg_h`] ?? null;
}

function buildLogTicks(domain: [number, number]): number[] {
  const low = Math.log10(domain[0]);
  const high = Math.log10(domain[1]);
  const step = Math.max(1, Math.ceil((high - low) / 4));
  const ticks: number[] = [];
  for (let exp = low; exp <= high; exp += step) {
    ticks.push(10 ** exp);
  }
  return ticks;
}

export function buildTrendChartModel(
  trendData: EmissionTrendPoint[],
  selected: EmissionKey[],
) {
  const latestPoint = trendData.at(-1);
  const series = EMISSION_SERIES_DEFINITIONS.filter((item) =>
    selected.includes(item.key),
  );
  const useLog = needsLogScale(
    series.map((item) => trendValue(latestPoint, item.key)),
  );

  const estimatedTotal = trendData.reduce(
    (sum, point) =>
      sum +
      (Number.isFinite(point.estimated_sample_count)
        ? point.estimated_sample_count
        : 0),
    0,
  );

  const chartData: EmissionTrendPoint[] = useLog
    ? trendData.map((point) => {
        const next: EmissionTrendPoint = { ...point };
        for (const item of series) {
          const value = trendValue(point, item.key);
          next[`${item.key}_kg_h`] = value != null && value > 0 ? value : null;
        }
        return next;
      })
    : trendData;

  const positiveValues = useLog
    ? trendData
        .flatMap((point) => series.map((item) => trendValue(point, item.key)))
        .filter(
          (value): value is number =>
            typeof value === "number" && Number.isFinite(value) && value > 0,
        )
    : [];
  const logDomain: [number, number] = positiveValues.length
    ? [
        10 ** Math.floor(Math.log10(Math.min(...positiveValues))),
        10 ** Math.max(1, Math.ceil(Math.log10(Math.max(...positiveValues)))),
      ]
    : [0.01, 10000];
  const logTicks = useLog ? buildLogTicks(logDomain) : undefined;

  return {
    series,
    useLog,
    estimatedTotal,
    chartData,
    logDomain,
    logTicks,
  };
}

export type TrendChartModel = ReturnType<typeof buildTrendChartModel>;
