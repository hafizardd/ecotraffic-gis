"use client";

import { memo, useCallback, useMemo } from "react";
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
  CHART_AXIS_LINE,
  CHART_CURSOR,
  CHART_GRID,
  CHART_RESIZE_DEBOUNCE_MS,
  CHART_TICK,
  ChartPending,
  ChartTooltip,
  dailyTicks,
} from "@/components/charts/theme";
import { useLanguage } from "@/context/LanguageContext";
import {
  formatChartTick,
  formatDateTimeWib,
  formatKg,
  formatLocalizedNumber,
} from "@/i18n/format";
import type { EmissionTrendPoint } from "@/types";
import { TREND_CHART_CONFIG, type TrendChartModel } from "./emisiTrendModel";

function EmisiTrendChart({
  trendData,
  model,
  resolving,
  rangeFrom,
  rangeTo,
}: {
  trendData: EmissionTrendPoint[];
  model: TrendChartModel;
  resolving: boolean;
  rangeFrom: string | null;
  rangeTo: string | null;
}) {
  const { t, lang } = useLanguage();
  const ticks = useMemo(
    () =>
      dailyTicks(
        trendData.map((point) => point.timestamp),
        rangeFrom,
        rangeTo,
      ),
    [trendData, rangeFrom, rangeTo],
  );
  const formatXAxis = useCallback(
    (value: string) => formatChartTick(value, lang, rangeFrom, rangeTo),
    [lang, rangeFrom, rangeTo],
  );
  const formatYAxis = useCallback(
    (value: number) => formatLocalizedNumber(value, lang, value < 1 ? 3 : 0),
    [lang],
  );

  return (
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
          initialDimension={TREND_CHART_CONFIG.initialDimension}
        >
          <LineChart
            data={model.chartData as Record<string, unknown>[]}
            margin={TREND_CHART_CONFIG.margin}
            accessibilityLayer
          >
            <CartesianGrid {...CHART_GRID} />
            <XAxis
              dataKey="timestamp"
              ticks={ticks}
              tickFormatter={formatXAxis}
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
              domain={
                model.useLog ? model.logDomain : TREND_CHART_CONFIG.linearDomain
              }
              allowDataOverflow={model.useLog}
              ticks={model.logTicks}
              tickFormatter={formatYAxis}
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
                activeDot={TREND_CHART_CONFIG.activeDot}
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

export default memo(EmisiTrendChart);
