"use client";

import { useCallback, useState } from "react";
import AnalyticsFilters from "@/components/Analytics/AnalyticsFilters";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { VEHICLES } from "@/constants/vehicles";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { formatLocalizedNumber } from "@/i18n/format";
import { fetchVehicleAnalytics } from "@/services/api";
import VehicleCompositionPanel from "./VehicleCompositionPanel";
import VehicleHourlyPanel from "./VehicleHourlyPanel";

export default function KendaraanPage() {
  const { query } = useEmissionAnalytics();
  const { t, lang } = useLanguage();
  const [reload, setReload] = useState(0);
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
          bordered
          title={t(failed ? "veh.errorTitle" : "veh.emptyTitle")}
          description={t(failed ? "veh.errorMeta" : "veh.emptyMeta")}
          className="min-h-80"
          action={
            failed ? (
              <Button
                variant="outline"
                onClick={() => setReload((value) => value + 1)}
              >
                {t("action.retry")}
              </Button>
            ) : null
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
                <Skeleton className="inline-block h-cap w-20 @lg:w-32" />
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

      <div className="@6xl:grid @6xl:grid-cols-2-3">
        <VehicleCompositionPanel
          classes={classes}
          total={total}
          hasFlow={hasFlow}
          loading={loading}
          resolving={resolving}
        />
        <VehicleHourlyPanel
          series={data?.series ?? []}
          bucket={data?.bucket}
          rangeFrom={rangeFrom}
          rangeTo={rangeTo}
          loading={loading}
          resolving={resolving}
        />
      </div>
    </>
  );
}
