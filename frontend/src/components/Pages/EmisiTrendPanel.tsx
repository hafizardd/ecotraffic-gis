"use client";

import { useState, type ReactNode } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import {
  CHART_AXIS_LINE,
  CHART_CURSOR,
  CHART_GRID,
  CHART_RESIZE_DEBOUNCE_MS,
  CHART_TICK,
  ChartPending,
  ChartTooltip,
  dailyTicks,
} from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { ORDERED_POLLUTANTS } from "@/constants/emissions";
import { useLanguage } from "@/context/LanguageContext";
import {
  formatChartTick,
  formatDateTimeWib,
  formatKg,
  formatLocalizedNumber,
} from "@/i18n/format";
import type { EmissionTrendPoint, PollutantKey } from "@/types";
import {
  buildTrendChartModel,
  buildTrendMeasures,
  TREND_PRESET_NAMES,
  TREND_PRESETS,
} from "./emisiTrendModel";

export default function EmisiTrendPanel({
  trendData,
  bucket,
  hasData,
  loading,
  resolving,
  failed,
  rangeFrom,
  rangeTo,
  windowLabel,
  retryButton,
}: {
  trendData: EmissionTrendPoint[];
  bucket: string | undefined;
  hasData: boolean;
  loading: boolean;
  resolving: boolean;
  failed: boolean;
  rangeFrom: string | null;
  rangeTo: string | null;
  windowLabel: string;
  retryButton: ReactNode;
}) {
  const { t, lang } = useLanguage();
  const [selected, setSelected] = useState<PollutantKey[]>([
    ...TREND_PRESETS.main,
  ]);
  const model = buildTrendChartModel(trendData, selected);
  const measures = buildTrendMeasures({
    bucket,
    hasData,
    points: trendData.length,
    samples: model.sampleTotal,
    estimated: model.estimatedTotal,
    lang,
    t,
  });

  let body: ReactNode;
  if (failed) {
    body = (
      <StateNotice
        error
        title={t("emisi.trend.errorTitle")}
        description={t("emisi.errorMeta")}
        action={retryButton}
      />
    );
  } else if (!resolving && !trendData.length) {
    body = (
      <StateNotice
        title={t("emisi.trend.emptyTitle")}
        description={t("emisi.trend.emptyMeta")}
      />
    );
  } else if (!resolving && !model.series.length) {
    body = (
      <p className="grid h-80 place-items-center bg-surface text-muted-foreground">
        {t("emisi.trend.none")}
      </p>
    );
  } else {
    body = (
      <div
        className="h-80"
        role="img"
        aria-label={t("emisi.trend.ariaChart", {
          list: model.series.map((item) => item.label).join(", "),
        })}
      >
        {resolving ? (
          <ChartPending label={t("emisi.trend.loading")} />
        ) : (
          <ResponsiveContainer
            width="100%"
            debounce={CHART_RESIZE_DEBOUNCE_MS}
            height="100%"
            initialDimension={{ width: 800, height: 320 }}
          >
            <LineChart
              data={model.chartData}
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
                width="auto"
                axisLine={false}
                tickLine={false}
                tick={CHART_TICK}
                scale={model.useLog ? "log" : "linear"}
                domain={model.useLog ? model.logDomain : [0, "auto"]}
                allowDataOverflow={model.useLog}
                ticks={model.logTicks}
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
              {model.series.map((item) => (
                <Line
                  key={item.key}
                  dataKey={`${item.key}_kg_h`}
                  name={item.label}
                  stroke={`var(--c-${item.key})`}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    );
  }

  return (
    <Panel
      title={t("emisi.trend.title")}
      description={t("emisi.trend.meta")}
      aside={
        model.useLog ? `${windowLabel}, ${t("emisi.trend.log")}` : windowLabel
      }
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          aria-label={t("emisi.trend.presets.aria")}
          value={model.preset}
          onValueChange={(name) => {
            if (name) {
              setSelected(TREND_PRESETS[name]);
            }
          }}
        >
          {TREND_PRESET_NAMES.map((name) => (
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
      {body}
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
  );
}
