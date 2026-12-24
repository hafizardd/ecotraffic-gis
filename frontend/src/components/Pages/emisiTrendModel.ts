import {
  EMISSION_DEFINITIONS,
  ORDERED_POLLUTANTS,
} from "@/constants/emissions";
import { formatBucketLabel, formatLocalizedNumber } from "@/i18n/format";
import type { Language } from "@/i18n/preferences";
import type { EmissionTrendPoint, PollutantKey } from "@/types";
import { needsLogScale } from "@/utils/emissionAnalytics";

export function buildTrendMeasures({
  bucket,
  hasData,
  points,
  samples,
  estimated,
  lang,
  t,
}: {
  bucket: string | undefined;
  hasData: boolean;
  points: number;
  samples: number;
  estimated: number;
  lang: Language;
  t: (key: string) => string;
}) {
  return [
    { label: t("measure.resolution"), value: formatBucketLabel(bucket, lang) },
    {
      label: t("measure.points"),
      value: formatLocalizedNumber(hasData ? points : null, lang, 0),
    },
    {
      label: t("measure.samples"),
      value: formatLocalizedNumber(hasData ? samples : null, lang, 0),
    },
    {
      label: t("measure.estimated"),
      value: formatLocalizedNumber(hasData ? estimated : null, lang, 0),
    },
  ];
}

export const TREND_PRESETS = {
  main: ["co", "nox", "tsp", "hc"],
  ghg: ["co2", "ch4", "n2o"],
  all: ORDERED_POLLUTANTS.map((item) => item.key),
} satisfies Record<string, PollutantKey[]>;

export const TREND_PRESET_NAMES = ["main", "ghg", "all"] as const;

export const TREND_SERIES_ITEMS = ORDERED_POLLUTANTS.map((item) => ({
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
  key: PollutantKey,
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
  selected: PollutantKey[],
) {
  const latestPoint = trendData.at(-1);
  const series = EMISSION_DEFINITIONS.filter((item) =>
    selected.includes(item.key),
  );
  const useLog = needsLogScale(
    series.map((item) => trendValue(latestPoint, item.key)),
  );

  const sampleTotal = trendData.reduce(
    (sum, point) =>
      sum + (Number.isFinite(point.sample_count) ? point.sample_count : 0),
    0,
  );
  const estimatedTotal = trendData.reduce(
    (sum, point) =>
      sum +
      (Number.isFinite(point.estimated_sample_count)
        ? point.estimated_sample_count
        : 0),
    0,
  );

  const chartData = useLog
    ? trendData.map((point) => {
        const next: Record<string, string | number | null> = {
          timestamp: point.timestamp,
        };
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

  const selectedSet = new Set(selected);
  const preset =
    TREND_PRESET_NAMES.find(
      (name) =>
        TREND_PRESETS[name].length === selected.length &&
        TREND_PRESETS[name].every((key) => selectedSet.has(key)),
    ) ?? null;

  return {
    series,
    useLog,
    sampleTotal,
    estimatedTotal,
    chartData,
    logDomain,
    logTicks,
    preset,
  };
}

export type TrendChartModel = ReturnType<typeof buildTrendChartModel>;
