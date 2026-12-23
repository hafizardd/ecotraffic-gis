"use client";
import { useCallback, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import AnalyticsFilters from "@/components/Analytics/AnalyticsFilters";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import {
  CHART_AXIS_LINE,
  CHART_GRID,
  CHART_RESIZE_DEBOUNCE_MS,
  CHART_TICK,
  ChartPending,
  ChartTooltip,
  dailyTicks,
  Swatch,
} from "@/components/charts/theme";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { VEHICLES } from "@/constants/vehicles";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import {
  formatBucketLabel,
  formatChartTick,
  formatDateTimeWib,
  formatLocalizedNumber,
  formatSharePercent,
} from "@/i18n/format";
import { fetchVehicleAnalytics } from "@/services/api";
import type { VehicleKey } from "@/types";

export default function KendaraanPage() {
  const { query } = useEmissionAnalytics();
  const { t, lang } = useLanguage();
  const [reload, setReload] = useState(0);
  const [visible, setVisible] = useState<VehicleKey[]>(() =>
    VEHICLES.map((vehicle) => vehicle.key),
  );
  const load = useCallback(
    (signal: AbortSignal) => fetchVehicleAnalytics(query, signal),
    [query],
  );
  const { data, loading, error } = useAnalyticsResource(
    `${JSON.stringify(query)}:${reload}`,
    load,
  );
  const resolving = loading && !data;
  const total = data?.total_vehicles_per_hour ?? null;
  const totalVkt = data?.total_vkt_km_h ?? null;
  const hasData = Boolean(
    data &&
    (total != null ||
      totalVkt != null ||
      data.series.length > 0 ||
      data.sample_count > 0),
  );
  const hasFlow = total != null && total > 0;
  const rangeFrom = query.from ?? data?.from ?? null;
  const rangeTo = query.to ?? data?.to ?? null;
  const shown = VEHICLES.filter((vehicle) => visible.includes(vehicle.key));

  const slices = new Map(
    (data?.composition ?? []).map((slice) => [slice.key, slice]),
  );
  const classes = VEHICLES.map((vehicle) => {
    const slice = slices.get(vehicle.key);
    const flow = data?.totals[vehicle.key] ?? slice?.vehicles_per_hour ?? null;
    return {
      ...vehicle,
      flow,
      vkt: data?.vkt[vehicle.key] ?? null,
      share: hasFlow && flow != null ? flow / total : (slice?.share ?? null),
    };
  });

  // Separators would swallow the bars once they are only a few pixels wide.
  const dense = (data?.series.length ?? 0) > 60;

  const header = (
    <PageHeader title={t("nav.kendaraan")}>
      <AnalyticsFilters />
    </PageHeader>
  );

  if (!resolving && !hasData) {
    const failed = Boolean(error);
    return (
      <>
        {header}
        <StateNotice
          error={failed}
          title={t(failed ? "veh.errorTitle" : "veh.emptyTitle")}
          description={t(failed ? "veh.errorMeta" : "veh.emptyMeta")}
          className="min-h-80 border-b"
          action={
            failed && (
              <Button
                variant="outline"
                onClick={() => setReload((value) => value + 1)}
              >
                {t("action.retry")}
              </Button>
            )
          }
        />
      </>
    );
  }

  return (
    <>
      {header}
      <dl
        aria-label={t("veh.kpi.aria")}
        aria-busy={loading}
        className="grid grid-cols-2 border-b"
      >
        {[
          { label: t("veh.totalFlow"), value: total, unit: t("unit.vehH") },
          { label: t("veh.totalVkt"), value: totalVkt, unit: t("unit.kmH") },
        ].map((item) => (
          <div
            key={item.label}
            className="min-w-0 p-4 not-first:border-l md:p-6"
          >
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="mt-1 font-heading text-2xl font-medium @lg:text-title @3xl:text-title-lg">
              {resolving ? (
                <Skeleton className="inline-block h-[0.7em] w-20 @lg:w-32" />
              ) : (
                formatLocalizedNumber(item.value, lang, 1)
              )}
              <small className="ml-1.5 inline-block font-sans text-sm font-normal tracking-normal text-muted-foreground">
                {item.unit}
              </small>
            </dd>
          </div>
        ))}
      </dl>

      <div className="@6xl:grid @6xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel
          title={t("veh.compTitle")}
          aria-busy={loading}
          className="@6xl:border-r"
        >
          <div
            className="flex h-6 gap-0.5 overflow-hidden rounded-sm bg-muted"
            role="img"
            aria-label={t("veh.compBarAria")}
          >
            {classes.map((item) =>
              hasFlow && item.flow != null && item.flow > 0 ? (
                <span
                  key={item.key}
                  style={{
                    width: `${(item.flow / total) * 100}%`,
                    background: item.color,
                  }}
                />
              ) : null,
            )}
          </div>
          <Table>
            <TableCaption className="sr-only">{t("veh.caption")}</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-0">{t("table.class")}</TableHead>
                <TableHead className="px-2 text-right">
                  {t("table.flow")}, {t("unit.vehH")}
                </TableHead>
                <TableHead className="px-2 text-right">
                  VKT, {t("unit.kmH")}
                </TableHead>
                <TableHead className="px-0 text-right">
                  {t("veh.share")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {classes.map((item) => (
                <TableRow
                  key={item.key}
                  className="tabular-nums hover:bg-transparent"
                >
                  <TableCell className="h-11 px-0">
                    <span className="flex items-center gap-2.5">
                      <Swatch color={item.color} />
                      {t(item.labelKey)}
                    </span>
                  </TableCell>
                  {[
                    {
                      key: "flow",
                      value: formatLocalizedNumber(item.flow, lang, 1),
                    },
                    {
                      key: "vkt",
                      value: formatLocalizedNumber(item.vkt, lang, 1),
                    },
                    {
                      key: "share",
                      value: formatSharePercent(item.share, lang),
                    },
                  ].map((cell) => (
                    <TableCell
                      key={cell.key}
                      className="h-11 px-2 text-right first-of-type:font-medium last:px-0"
                    >
                      {resolving ? (
                        <Skeleton className="ml-auto h-3 w-12" />
                      ) : (
                        cell.value
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-caption text-muted-foreground">
            {t("veh.method")}
          </p>
        </Panel>

        <Panel
          title={t("veh.hourlyTitle")}
          aside={data?.bucket && formatBucketLabel(data.bucket, lang)}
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
          {!resolving && !data?.series.length ? (
            <StateNotice
              title={t("veh.hourlyEmptyTitle")}
              description={t("veh.hourlyEmptyMeta")}
            />
          ) : !shown.length ? (
            <p className="grid h-80 place-items-center bg-surface text-muted-foreground">
              {t("veh.hourlyNone")}
            </p>
          ) : (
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
                    data={data?.series}
                    margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
                    barCategoryGap="20%"
                    accessibilityLayer
                  >
                    <CartesianGrid {...CHART_GRID} />
                    <XAxis
                      dataKey="timestamp"
                      ticks={dailyTicks(
                        (data?.series ?? []).map((point) => point.timestamp),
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
                        radius={
                          index === shown.length - 1 ? [4, 4, 0, 0] : undefined
                        }
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
