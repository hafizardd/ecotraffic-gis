"use client";

import { memo, useCallback, useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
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
} from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { useRollingCo2eqSeries } from "@/hooks/useRollingCo2eqSeries";
import { formatG, formatLocalizedNumber, formatTimeWib } from "@/i18n/format";
import type { EmissionUpdate } from "@/types";

const INITIAL_DIMENSION = { width: 300, height: 176 };
const CHART_MARGIN = { top: 8, right: 4, left: 0, bottom: 0 };
const ACTIVE_DOT = { r: 4 };

interface EmissionChartProps {
  cameraId: string | null;
  liveEmission: EmissionUpdate | null;
  unavailable?: boolean;
}

function EmissionChart({
  cameraId,
  liveEmission,
  unavailable = false,
}: EmissionChartProps) {
  const { t, lang } = useLanguage();
  const { rows, visibleData, loading, error, reload } = useRollingCo2eqSeries(
    cameraId,
    liveEmission,
  );

  const { average, peak } = useMemo(() => {
    if (!visibleData.length) {
      return { average: null, peak: null };
    }
    let sum = 0;
    let max = Number.NEGATIVE_INFINITY;
    for (const point of visibleData) {
      sum += point.co2eq;
      if (point.co2eq > max) {
        max = point.co2eq;
      }
    }
    return { average: sum / visibleData.length, peak: max };
  }, [visibleData]);

  const formatXAxis = useCallback(
    (value: string) => formatTimeWib(value, lang) ?? "",
    [lang],
  );
  const formatYAxis = useCallback(
    (value: number) => formatLocalizedNumber(value, lang, 0),
    [lang],
  );

  const showError = error || (unavailable && !rows.length);
  const showLoading = loading && !showError;
  const showEmpty = !loading && !showError && !visibleData.length;

  if (showError) {
    return (
      <Panel title={t("live.roll.title")} aria-busy={showLoading}>
        <StateNotice
          error
          title={t("live.roll.errorTitle")}
          description={t("live.roll.errorMeta")}
          action={
            <Button variant="outline" onClick={reload}>
              {t("action.retry")}
            </Button>
          }
        />
      </Panel>
    );
  }

  if (showEmpty) {
    return (
      <Panel title={t("live.roll.title")} aria-busy={showLoading}>
        <StateNotice
          title={t("live.roll.emptyTitle")}
          description={t("live.roll.emptyMeta")}
        />
      </Panel>
    );
  }

  return (
    <Panel title={t("live.roll.title")} aria-busy={showLoading}>
      <dl className="flex gap-8 tabular-nums">
        {[
          { label: t("live.roll.avg"), value: average },
          { label: t("live.roll.peak"), value: peak },
        ].map((item) => (
          <div key={item.label}>
            <dt className="text-caption text-muted-foreground">{item.label}</dt>
            <dd className="font-medium">
              {showLoading ? (
                <Skeleton className="inline-block h-cap w-20" />
              ) : (
                `${formatG(item.value, lang)} ${t("unit.gmin")}`
              )}
            </dd>
          </div>
        ))}
      </dl>
      <div className="h-44" role="img" aria-label={t("live.roll.aria")}>
        {showLoading ? (
          <ChartPending label={t("live.roll.loading")} />
        ) : (
          <ResponsiveContainer
            width="100%"
            debounce={CHART_RESIZE_DEBOUNCE_MS}
            height="100%"
            initialDimension={INITIAL_DIMENSION}
          >
            <AreaChart data={visibleData} margin={CHART_MARGIN}>
              <CartesianGrid {...CHART_GRID} />
              <XAxis
                dataKey="timestamp"
                tickFormatter={formatXAxis}
                minTickGap={40}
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
                tickFormatter={formatYAxis}
              />
              <Tooltip
                cursor={CHART_CURSOR}
                content={({ active, payload, label }) =>
                  active && payload.length ? (
                    <ChartTooltip
                      label={`${formatTimeWib(String(label), lang) ?? ""} WIB`}
                      rows={[
                        {
                          name: "CO₂eq",
                          value: `${formatG(Number(payload[0].value), lang)} ${t("unit.gmin")}`,
                          color: "var(--c-co2eq)",
                        },
                      ]}
                    />
                  ) : null
                }
              />
              <Area
                type="monotone"
                dataKey="co2eq"
                name="CO₂eq"
                stroke="var(--c-co2eq)"
                strokeWidth={2}
                fill="var(--c-co2eq)"
                fillOpacity={0.1}
                dot={false}
                activeDot={ACTIVE_DOT}
                connectNulls={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </Panel>
  );
}

export default memo(EmissionChart);
