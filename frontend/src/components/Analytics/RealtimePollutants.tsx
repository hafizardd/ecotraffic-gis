"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Swatch } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import {
  EMISSION_DEFINITIONS,
  ORDERED_POLLUTANTS,
} from "@/constants/emissions";
import { useEmissionsConnection } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { useSegmentEmissions } from "@/hooks/useLiveEmissions";
import { formatG, formatKg, formatTimeWib } from "@/i18n/format";
import { fetchLatestSegmentEmissions } from "@/services/api";
import { isNewerSegment } from "@/utils/emissionAnalytics";

export default function RealtimePollutants() {
  const segmentEmissions = useSegmentEmissions();
  const { connectionStatus } = useEmissionsConnection();
  const { t, lang } = useLanguage();
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["latest-segment-emissions"],
    queryFn: ({ signal }) =>
      fetchLatestSegmentEmissions({ source_mode: "CSV_AND_LIVE" }, signal),
    // The socket pushes every new fact; poll only while it is down.
    refetchInterval: connectionStatus === "connected" ? false : 15_000,
  });

  const loadedSummary = data?.summary;
  // One segment is mapped to the live camera; its WebSocket payload is fresher
  // than the polled summary, so prefer it when newer.
  const liveSegment = Object.values(segmentEmissions).at(0);
  const matches =
    liveSegment &&
    (!loadedSummary?.observed_at ||
      !loadedSummary.processed_at ||
      isNewerSegment(liveSegment, {
        observed_at: loadedSummary.observed_at,
        processed_at: loadedSummary.processed_at,
      }));
  const summary = matches
    ? { ...liveSegment, segment_count: 1 }
    : loadedSummary;
  const isLoading = isPending && !matches;
  const rates = summary?.emissions_kg_h;
  const hasRates = Boolean(
    rates &&
    EMISSION_DEFINITIONS.some(({ key: pollutant }) => rates[pollutant] != null),
  );
  const observed = formatTimeWib(summary?.observed_at, lang);

  let content: ReactNode;
  if (isError && !matches) {
    content = (
      <StateNotice
        error
        title={t("emisi.latestErrorTitle")}
        description={t("emisi.latestErrorMeta")}
        action={
          <Button variant="outline" onClick={() => void refetch()}>
            {t("action.retry")}
          </Button>
        }
      />
    );
  } else if (!isLoading && !hasRates) {
    content = (
      <StateNotice
        title={t("emisi.latestEmptyTitle")}
        description={t("emisi.latestEmptyMeta")}
      />
    );
  } else {
    content = (
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border @3xl:grid-cols-5">
        {ORDERED_POLLUTANTS.map(({ key: pollutant, label }) => {
          const kgH = rates?.[pollutant];
          const lead = pollutant === "co2";
          return (
            <div
              key={pollutant}
              className={cn(
                "flex min-w-0 flex-col bg-background p-4",
                lead &&
                  "col-span-2 justify-between bg-surface @3xl:col-span-1 @3xl:row-span-2",
                pollutant === "n2o" && "col-span-2 @3xl:col-span-2",
              )}
            >
              <dt className="flex items-center gap-2.5 font-medium">
                <Swatch color={`var(--c-${pollutant})`} />
                {label}
              </dt>
              <dd className="mt-3">
                <span
                  className={cn(
                    "block font-heading font-medium",
                    lead
                      ? "text-title @6xl:text-title-lg"
                      : "text-xl @md:text-2xl",
                  )}
                >
                  {isLoading ? (
                    <Skeleton className="inline-block h-cap w-20" />
                  ) : (
                    formatG(kgH == null ? null : (kgH * 1000) / 60, lang)
                  )}
                  <small className="ml-1.5 inline-block font-sans text-caption font-normal tracking-normal text-muted-foreground">
                    {t("unit.gmin")}
                  </small>
                </span>
                <span className="text-caption text-muted-foreground">
                  {isLoading ? (
                    <Skeleton className="inline-block h-cap w-12" />
                  ) : (
                    formatKg(kgH, lang)
                  )}{" "}
                  {t("unit.kgH")}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
    );
  }

  return (
    <Panel
      title={t("emisi.latestTitle")}
      aside={
        observed && hasRates ? t("emisi.latestObserved", { t: observed }) : null
      }
      aria-busy={isLoading}
    >
      {content}
    </Panel>
  );
}
