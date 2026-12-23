"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fetchCameraEmissions } from "@/services/api";
import { EmissionUpdate } from "@/types";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Panel } from "@/components/ui/panel";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { formatG, formatLocalizedNumber, formatTimeWib } from "@/i18n/format";

interface EmissionChartProps {
  cameraId: string | null;
  liveEmission: EmissionUpdate | null;
  unavailable?: boolean;
}

interface Co2Point {
  timestamp: string;
  co2: number;
}

const WINDOW_MS = 30 * 60 * 1000;

function toPoint(timestamp: string, co2: unknown): Co2Point | null {
  const value = Number(co2);
  if (!Number.isFinite(value)) return null;
  return { timestamp, co2: value };
}

// Live messages arrive about once a second. One point per minute keeps the
// whole window on screen instead of its last few seconds.
function minuteOf(point: Co2Point): number {
  return Math.floor(Date.parse(point.timestamp) / 60000);
}

export default function EmissionChart({
  cameraId,
  liveEmission,
  unavailable = false,
}: EmissionChartProps) {
  const { t, lang } = useLanguage();
  const [rows, setRows] = useState<Co2Point[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!cameraId) return;
    let active = true;
    const stateTimer = window.setTimeout(() => {
      if (active) {
        setLoading(true);
        setError(false);
      }
    }, 0);
    fetchCameraEmissions(cameraId, 50)
      .then((res) => {
        if (!active) return;
        const points = res.emissions
          .map((row) => toPoint(row.timestamp, row.total_co2_g_per_min))
          .filter((point): point is Co2Point => point !== null)
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        setRows(points);
        setError(false);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(stateTimer);
    };
  }, [cameraId, reloadToken]);

  useEffect(() => {
    if (!liveEmission) return;
    const point = toPoint(
      liveEmission.timestamp,
      liveEmission.total_co2_g_per_min,
    );
    if (!point) return;
    const timer = window.setTimeout(
      () =>
        setRows((previous) =>
          [
            ...previous.filter((item) => minuteOf(item) !== minuteOf(point)),
            point,
          ]
            .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
            .slice(-50),
        ),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [liveEmission]);

  const visibleData = useMemo(() => {
    if (!rows.length) return [];
    const latest = Math.max(
      ...rows
        .map((point) => Date.parse(point.timestamp))
        .filter(Number.isFinite),
    );
    if (!Number.isFinite(latest)) return rows;
    return rows.filter((point) => {
      const time = Date.parse(point.timestamp);
      return (
        Number.isFinite(time) && time >= latest - WINDOW_MS && time <= latest
      );
    });
  }, [rows]);

  const values = visibleData.map((point) => point.co2);
  const average = values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
  const peak = values.length ? Math.max(...values) : null;
  const showError = error || (unavailable && !rows.length);
  const showLoading = loading && !showError;
  const showEmpty = !loading && !showError && !visibleData.length;

  return (
    <Panel title={t("live.roll.title")} aria-busy={showLoading}>
      {showError ? (
        <StateNotice
          error
          title={t("live.roll.errorTitle")}
          description={t("live.roll.errorMeta")}
          action={
            <Button
              variant="outline"
              onClick={() => setReloadToken((value) => value + 1)}
            >
              {t("action.retry")}
            </Button>
          }
        />
      ) : showEmpty ? (
        <StateNotice
          title={t("live.roll.emptyTitle")}
          description={t("live.roll.emptyMeta")}
        />
      ) : (
        <>
          <dl className="flex gap-8 tabular-nums">
            {[
              { label: t("live.roll.avg"), value: average },
              { label: t("live.roll.peak"), value: peak },
            ].map((item) => (
              <div key={item.label}>
                <dt className="text-caption text-muted-foreground">
                  {item.label}
                </dt>
                <dd className="font-medium">
                  {showLoading ? (
                    <Skeleton className="inline-block h-[0.7em] w-20" />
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
                    axisLine={CHART_AXIS_LINE}
                    tickLine={false}
                    tickMargin={8}
                    minTickGap={32}
                    tick={CHART_TICK}
                    tickFormatter={(value) =>
                      formatTimeWib(String(value), lang) ?? ""
                    }
                  />
                  <YAxis
                    width="auto"
                    axisLine={false}
                    tickLine={false}
                    tickCount={4}
                    tick={CHART_TICK}
                    tickFormatter={(value) =>
                      formatLocalizedNumber(Number(value), lang, 0)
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
        </>
      )}
    </Panel>
  );
}
