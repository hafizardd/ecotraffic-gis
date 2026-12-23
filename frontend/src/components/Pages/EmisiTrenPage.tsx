"use client";
import { useCallback, useState } from "react";
import { cn } from "cn";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  EMISSION_DEFINITIONS,
  ORDERED_POLLUTANTS,
} from "@/constants/emissions";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { fetchEmissionTrend, fetchPollutantComposition } from "@/services/api";
import type { EmissionTrendPoint, PollutantKey } from "@/types";
import { buildPeakSummary, needsLogScale } from "@/utils/emissionAnalytics";
import {
  EMPTY_VALUE,
  formatBucketLabel,
  formatChartTick,
  formatDateWib,
  formatDateTimeWib,
  formatKg,
  formatLocalizedNumber,
  formatSharePercent,
  formatSignedPercent,
  formatTimeWib,
  formatWindowRangeWib,
} from "@/i18n/format";
import AnalyticsFilters from "../Analytics/AnalyticsFilters";
import RealtimePollutants from "../Analytics/RealtimePollutants";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import {
  CHART_AXIS_LINE,
  CHART_CURSOR,
  CHART_GRID,
  CHART_TICK,
  ChartPending,
  ChartTooltip,
  dailyTicks,
  entranceProps,
  Swatch,
  useChartEntrance,
} from "@/components/charts/theme";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";

const PRESETS = {
  main: ["co", "nox", "tsp", "hc"],
  ghg: ["co2", "ch4", "n2o"],
  all: ORDERED_POLLUTANTS.map((item) => item.key),
} satisfies Record<string, PollutantKey[]>;
const PRESET_NAMES = ["main", "ghg", "all"] as const;

function trendValue(
  point: EmissionTrendPoint | undefined,
  key: PollutantKey,
): number | null {
  if (!point) return null;
  return point[`${key}_kg_h`];
}

export default function EmisiTrenPage() {
  const { filter, query } = useEmissionAnalytics();
  const { t, lang } = useLanguage();
  const [selected, setSelected] = useState<PollutantKey[]>([...PRESETS.main]);
  const [reload, setReload] = useState(0);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [trend, composition] = await Promise.all([
        fetchEmissionTrend(query, signal),
        fetchPollutantComposition(query, signal),
      ]);
      return { trend, composition };
    },
    [query],
  );
  const { data, loading, error } = useAnalyticsResource(
    `${JSON.stringify(query)}:${reload}`,
    load,
  );
  const resolving = loading && !data;
  const trendData = data?.trend.data ?? [];
  const hasTrend = trendData.length > 0;
  const compositionData = data?.composition.data ?? [];
  const compositionByKey = new Map(
    compositionData.map((item) => [item.key, item.kg_h]),
  );
  const totalMass = ORDERED_POLLUTANTS.reduce((sum, { key }) => {
    const value = compositionByKey.get(key);
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? sum + value
      : sum;
  }, 0);
  const hasComposition = totalMass > 0;
  const summary = buildPeakSummary(trendData, data?.trend.bucket);
  const latestPoint = trendData.at(-1);
  const series = EMISSION_DEFINITIONS.filter((item) =>
    selected.includes(item.key),
  );
  const useLog = needsLogScale(
    series.map((item) => trendValue(latestPoint, item.key)),
  );
  const rangeFrom = query.from ?? data?.trend.from ?? null;
  const rangeTo = query.to ?? data?.trend.to ?? null;
  const windowLabel =
    filter.from && filter.to
      ? formatWindowRangeWib(filter.from, filter.to, lang)
      : t(`range.window.${filter.timeRange}`);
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
          const field = `${item.key}_kg_h`;
          const value = trendValue(point, item.key);
          next[field] = value != null && value > 0 ? value : null;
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
  const logTicks = useLog
    ? (() => {
        const low = Math.log10(logDomain[0]);
        const high = Math.log10(logDomain[1]);
        const step = Math.max(1, Math.ceil((high - low) / 4));
        const ticks: number[] = [];
        for (let exp = low; exp <= high; exp += step) ticks.push(10 ** exp);
        return ticks;
      })()
    : undefined;
  const entrance = useChartEntrance(hasTrend && series.length > 0);
  const peakMax = summary
    ? Math.max(...summary.bars.map((bar) => bar.value), 0)
    : 0;
  const peakBarLabel = (timestamp: string): string => {
    if (!summary) return EMPTY_VALUE;
    const firstDate = formatDateWib(summary.bars[0].timestamp, lang, false);
    const lastDate = formatDateWib(summary.bars.at(-1)?.timestamp, lang, false);
    const time = formatTimeWib(timestamp, lang) ?? EMPTY_VALUE;
    return firstDate === lastDate
      ? time
      : `${formatDateWib(timestamp, lang, false)} ${time}`;
  };
  const preset =
    PRESET_NAMES.find(
      (name) =>
        PRESETS[name].length === selected.length &&
        PRESETS[name].every((key) => selected.includes(key)),
    ) ?? null;
  const retry = () => setReload((value) => value + 1);

  const failed = Boolean(!data && error);
  const retryButton = (
    <Button variant="outline" onClick={retry}>
      {t("action.retry")}
    </Button>
  );
  const measures = [
    {
      label: t("measure.resolution"),
      value: formatBucketLabel(data?.trend.bucket, lang),
    },
    {
      label: t("measure.points"),
      value: formatLocalizedNumber(data && trendData.length, lang, 0),
    },
    {
      label: t("measure.samples"),
      value: formatLocalizedNumber(data && sampleTotal, lang, 0),
    },
    {
      label: t("measure.estimated"),
      value: formatLocalizedNumber(data && estimatedTotal, lang, 0),
    },
  ];

  return (
    <>
      <PageHeader title={t("nav.emisi")}>
        <AnalyticsFilters />
      </PageHeader>
      <RealtimePollutants />

      <Panel
        title={t("emisi.trend.title")}
        description={t("emisi.trend.meta")}
        aside={
          <>
            {windowLabel}
            {useLog && <div>{t("emisi.trend.log")}</div>}
          </>
        }
        aria-busy={loading}
      >
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            aria-label={t("emisi.trend.presets.aria")}
            value={preset}
            onValueChange={(name) => {
              if (name) setSelected(PRESETS[name]);
            }}
          >
            {PRESET_NAMES.map((name) => (
              <SegmentedControlItem key={name} value={name}>
                {t(`emisi.preset.${name}`)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <SeriesToggles
            items={ORDERED_POLLUTANTS.map((item) => ({
              key: item.key,
              label: item.label,
              color: `var(--c-${item.key})`,
            }))}
            active={selected}
            onChange={setSelected}
            label={t("emisi.series.aria")}
          />
        </div>
        {failed ? (
          <StateNotice
            error
            title={t("emisi.trend.errorTitle")}
            description={t("emisi.errorMeta")}
            action={retryButton}
          />
        ) : !resolving && !hasTrend ? (
          <StateNotice
            title={t("emisi.trend.emptyTitle")}
            description={t("emisi.trend.emptyMeta")}
          />
        ) : !resolving && !series.length ? (
          <p className="grid h-80 place-items-center bg-surface text-muted-foreground">
            {t("emisi.trend.none")}
          </p>
        ) : (
          <div
            className="h-80"
            role="img"
            aria-label={t("emisi.trend.ariaChart", {
              list: series.map((item) => item.label).join(", "),
            })}
          >
            {resolving ? (
              <ChartPending label={t("emisi.trend.loading")} />
            ) : (
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 800, height: 320 }}
              >
                <LineChart
                  data={chartData}
                  margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  accessibilityLayer
                >
                  <CartesianGrid {...CHART_GRID} />
                  <XAxis
                    dataKey="timestamp"
                    ticks={dailyTicks(
                      trendData.map((point) => point.timestamp),
                      rangeFrom,
                      rangeTo,
                    )}
                    tickFormatter={(value: string) =>
                      formatChartTick(value, lang, rangeFrom, rangeTo)
                    }
                    minTickGap={48}
                    tickMargin={8}
                    axisLine={CHART_AXIS_LINE}
                    tickLine={false}
                    tick={CHART_TICK}
                  />
                  <YAxis
                    width={56}
                    axisLine={false}
                    tickLine={false}
                    tick={CHART_TICK}
                    scale={useLog ? "log" : "linear"}
                    domain={useLog ? logDomain : [0, "auto"]}
                    allowDataOverflow={useLog}
                    ticks={logTicks}
                    tickFormatter={(value: number) =>
                      formatLocalizedNumber(value, lang, value < 1 ? 3 : 0)
                    }
                  />
                  <Tooltip
                    cursor={CHART_CURSOR}
                    content={({ active, payload, label }) =>
                      active && payload.length ? (
                        <ChartTooltip
                          label={formatDateTimeWib(String(label), lang)}
                          rows={payload.map((item) => ({
                            name: String(item.name),
                            value: `${formatKg(typeof item.value === "number" ? item.value : null, lang)} ${t("unit.kgH")}`,
                            color: item.color,
                          }))}
                        />
                      ) : null
                    }
                  />
                  {series.map((item, index) => (
                    <Line
                      key={item.key}
                      dataKey={`${item.key}_kg_h`}
                      name={item.label}
                      stroke={`var(--c-${item.key})`}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4 }}
                      connectNulls={false}
                      {...entranceProps(entrance.active, index)}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        )}
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-caption">
          {measures.map((item) => (
            <div key={item.label} className="flex items-center gap-2">
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="font-medium tabular-nums">
                {resolving ? <Skeleton className="h-3 w-8" /> : item.value}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      <div className="@4xl:grid @4xl:grid-cols-2">
        <Panel
          title={t("emisi.comp.title")}
          description={t("emisi.comp.meta")}
          aside={t("unit.kgH")}
          aria-busy={loading}
          className="@4xl:border-r"
        >
          {failed ? (
            <StateNotice
              error
              title={t("emisi.comp.errorTitle")}
              description={t("emisi.errorMeta")}
              action={retryButton}
            />
          ) : !resolving && !hasComposition ? (
            <StateNotice
              title={t("emisi.comp.emptyTitle")}
              description={t("emisi.comp.emptyMeta")}
            />
          ) : (
            <>
              <div
                className="flex h-6 gap-0.5 overflow-hidden rounded-sm bg-muted"
                role="img"
                aria-label={t("emisi.comp.barAria")}
              >
                {ORDERED_POLLUTANTS.map(({ key }) => {
                  const value = compositionByKey.get(key);
                  return value != null && value > 0 ? (
                    <span
                      key={key}
                      style={{
                        width: `${(value / totalMass) * 100}%`,
                        background: `var(--c-${key})`,
                      }}
                    />
                  ) : null;
                })}
              </div>
              <dl className="grid gap-x-8 tabular-nums @xl:grid-cols-2">
                {ORDERED_POLLUTANTS.map(({ key, label }) => {
                  const value = compositionByKey.get(key) ?? null;
                  return (
                    <div
                      key={key}
                      className="flex h-10 items-center gap-2.5 border-b"
                    >
                      <Swatch color={`var(--c-${key})`} />
                      <dt className="flex-1">{label}</dt>
                      {resolving ? (
                        <Skeleton className="h-3 w-24" />
                      ) : (
                        <>
                          <dd className="font-medium">
                            {formatKg(value, lang)}
                          </dd>
                          <dd className="w-16 text-right text-muted-foreground">
                            {formatSharePercent(
                              value == null ? null : value / totalMass,
                              lang,
                            )}
                          </dd>
                        </>
                      )}
                    </div>
                  );
                })}
              </dl>
            </>
          )}
        </Panel>

        <Panel
          title={t("emisi.peak.title")}
          description={t("emisi.peak.meta")}
          aria-busy={loading}
        >
          {failed ? (
            <StateNotice
              error
              title={t("emisi.trend.errorTitle")}
              description={t("emisi.errorMeta")}
              action={retryButton}
            />
          ) : !resolving && !summary ? (
            <StateNotice
              title={t("emisi.peak.emptyTitle")}
              description={t("emisi.peak.emptyMeta")}
            />
          ) : (
            <>
              <div>
                <div className="font-heading text-title">
                  {summary ? (
                    <>
                      {formatKg(summary.peakValue, lang)}
                      <small className="ml-1.5 font-sans text-caption font-normal tracking-normal text-muted-foreground">
                        {t("unit.kgH")}
                      </small>
                    </>
                  ) : (
                    <Skeleton className="my-1.5 h-7 w-32" />
                  )}
                </div>
                <div className="text-muted-foreground tabular-nums">
                  {summary ? (
                    <>
                      {formatWindowRangeWib(
                        summary.windowStart,
                        summary.windowEnd,
                        lang,
                      )}
                      {summary.deltaPercent != null &&
                        `, ${t("emisi.peak.delta", {
                          v: formatSignedPercent(summary.deltaPercent, lang),
                        })}`}
                    </>
                  ) : (
                    <Skeleton className="my-1 h-3 w-48" />
                  )}
                </div>
              </div>
              {resolving ? (
                <div className="h-40">
                  <ChartPending label={t("emisi.trend.loading")} />
                </div>
              ) : (
                summary &&
                summary.bars.length >= 2 && (
                  <div>
                    <div
                      className="flex h-40 items-end gap-1 border-b border-border-strong"
                      role="img"
                      aria-label={t("emisi.peak.barsAria", {
                        t: formatDateTimeWib(summary.peakTimestamp, lang),
                      })}
                    >
                      {summary.bars.map((bar) => (
                        <span
                          key={bar.timestamp}
                          className={cn(
                            "flex-1 rounded-t-sm",
                            bar.isPeak
                              ? "bg-(--c-co2)"
                              : "bg-(--chart-neutral)",
                          )}
                          style={{
                            height: `${peakMax > 0 ? Math.max(2, (bar.value / peakMax) * 100) : 2}%`,
                          }}
                          title={`${formatDateTimeWib(bar.timestamp, lang)}, ${formatKg(bar.value, lang)} ${t("unit.kgH")}`}
                        />
                      ))}
                    </div>
                    <div
                      className="flex justify-between pt-2 text-xs text-muted-foreground tabular-nums"
                      aria-hidden="true"
                    >
                      {[
                        summary.bars[0],
                        summary.bars[Math.floor(summary.bars.length / 2)],
                        summary.bars[summary.bars.length - 1],
                      ].map((bar, index) => (
                        <span key={index}>{peakBarLabel(bar.timestamp)}</span>
                      ))}
                    </div>
                  </div>
                )
              )}
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
