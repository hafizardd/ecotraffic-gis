"use client";

import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import {
  CHART_AXIS_LINE,
  CHART_GRID,
  CHART_RESIZE_DEBOUNCE_MS,
  CHART_TICK,
  ChartPending,
  ChartTooltip,
  dailyTicks,
} from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
import StateNotice from "@/components/ui/state-notice";
import { VEHICLES } from "@/constants/vehicles";
import { useLanguage } from "@/context/LanguageContext";
import {
  formatBucketLabel,
  formatChartTick,
  formatDateTimeWib,
  formatLocalizedNumber,
} from "@/i18n/format";
import type { VehicleAnalyticsResponse, VehicleKey } from "@/types";

export default function VehicleHourlyPanel({
  series,
  bucket,
  rangeFrom,
  rangeTo,
  loading,
  resolving,
}: {
  series: VehicleAnalyticsResponse["series"];
  bucket: string | undefined;
  rangeFrom: string | null;
  rangeTo: string | null;
  loading: boolean;
  resolving: boolean;
}) {
  const { t, lang } = useLanguage();
  const [visible, setVisible] = useState<VehicleKey[]>(() =>
    VEHICLES.map((vehicle) => vehicle.key),
  );
  const shown = VEHICLES.filter((vehicle) => visible.includes(vehicle.key));
  // Separators would swallow the bars once they are only a few pixels wide.
  const dense = series.length > 60;

  let body: ReactNode;
  if (!resolving && !series.length) {
    body = (
      <StateNotice
        title={t("veh.hourlyEmptyTitle")}
        description={t("veh.hourlyEmptyMeta")}
      />
    );
  } else if (!shown.length) {
    body = (
      <p className="grid h-80 place-items-center bg-surface text-muted-foreground">
        {t("veh.hourlyNone")}
      </p>
    );
  } else {
    body = (
      <div
        className="h-80"
        role="img"
        aria-label={t("veh.hourlyAria", {
          list: shown.map((vehicle) => t(vehicle.labelKey)).join(", "),
        })}
      >
        {resolving ? (
          <ChartPending label={t("veh.loading")} />
        ) : (
          <ResponsiveContainer
            width="100%"
            debounce={CHART_RESIZE_DEBOUNCE_MS}
            height="100%"
            initialDimension={{ width: 800, height: 320 }}
          >
            <BarChart
              data={series}
              margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
              barCategoryGap="20%"
              accessibilityLayer
            >
              <CartesianGrid {...CHART_GRID} />
              <XAxis
                dataKey="timestamp"
                ticks={dailyTicks(
                  series.map((point) => point.timestamp),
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
                tickFormatter={(value: number) =>
                  formatLocalizedNumber(value, lang, 0)
                }
              />
              <Tooltip
                cursor={{ fill: "var(--accent)" }}
                content={({ active, payload, label }) =>
                  active && payload.length ? (
                    <ChartTooltip
                      label={formatDateTimeWib(String(label), lang)}
                      rows={payload.map((item) => ({
                        name: String(item.name),
                        value: `${formatLocalizedNumber(typeof item.value === "number" ? item.value : null, lang, 1)} ${t("unit.vehH")}`,
                        color: item.color,
                      }))}
                    />
                  ) : null
                }
              />
              {shown.map((vehicle, index) => (
                <Bar
                  key={vehicle.key}
                  dataKey={`${vehicle.key}_veh_h`}
                  name={t(vehicle.labelKey)}
                  stackId="classes"
                  fill={vehicle.color}
                  stroke="var(--background)"
                  strokeWidth={dense ? 0 : 1}
                  radius={index === shown.length - 1 ? [4, 4, 0, 0] : undefined}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    );
  }

  return (
    <Panel
      title={t("veh.hourlyTitle")}
      aside={bucket ? formatBucketLabel(bucket, lang) : null}
      aria-busy={loading}
    >
      <SeriesToggles
        items={VEHICLES.map((vehicle) => ({
          key: vehicle.key,
          label: t(vehicle.labelKey),
          color: vehicle.color,
        }))}
        active={visible}
        onChange={setVisible}
        label={t("veh.legend")}
      />
      {body}
    </Panel>
  );
}
