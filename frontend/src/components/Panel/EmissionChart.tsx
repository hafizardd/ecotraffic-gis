"use client";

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
import { useRollingCo2Series } from "@/hooks/useRollingCo2Series";
import { formatG, formatLocalizedNumber, formatTimeWib } from "@/i18n/format";
import type { EmissionUpdate } from "@/types";

interface EmissionChartProps {
  cameraId: string | null;
  liveEmission: EmissionUpdate | null;
  unavailable?: boolean;
}

export default function EmissionChart({
  cameraId,
  liveEmission,
  unavailable = false,
}: EmissionChartProps) {
  const { t, lang } = useLanguage();
  const { rows, visibleData, loading, error, reload } = useRollingCo2Series(
    cameraId,
    liveEmission,
  );

  const values = visibleData.map((point) => point.co2);
  const average = values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
  const peak = values.length ? Math.max(...values) : null;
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
            initialDimension={{ width: 300, height: 176 }}
          >
            <AreaChart
              data={visibleData}
              margin={{ top: 8, right: 4, left: 0, bottom: 0 }}
            >
              <CartesianGrid {...CHART_GRID} />
              <XAxis
                dataKey="timestamp"
                tickFormatter={(value: string) =>
                  formatTimeWib(value, lang) ?? ""
                }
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
                tickFormatter={(value: number) =>
                  formatLocalizedNumber(value, lang, 0)
                }
              />
              <Tooltip
                cursor={CHART_CURSOR}
                content={({ active, payload, label }) =>
                  active && payload.length ? (
                    <ChartTooltip
                      label={`${formatTimeWib(String(label), lang) ?? ""} WIB`}
                      rows={[
                        {
                          name: "CO₂",
                          value: `${formatG(Number(payload[0].value), lang)} ${t("unit.gmin")}`,
                          color: "var(--c-co2)",
                        },
                      ]}
                    />
                  ) : null
                }
              />
              <Area
                type="monotone"
                dataKey="co2"
                name="CO₂"
                stroke="var(--c-co2)"
                strokeWidth={2}
                fill="var(--c-co2)"
                fillOpacity={0.1}
                dot={false}
                activeDot={{ r: 4 }}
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
