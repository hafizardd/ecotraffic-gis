"use client";
import { useEffect, useState } from "react";
import { cn } from "cn";
import { Swatch } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import {
  EMISSION_DEFINITIONS,
  ORDERED_POLLUTANTS,
} from "@/constants/emissions";
import { fetchLatestSegmentEmissions } from "@/services/api";
import { isNewerSegment } from "@/utils/emissionAnalytics";
import { formatG, formatKg, formatTimeWib } from "@/i18n/format";
import type { LatestSegmentEmissionsResponse } from "@/types";

export default function RealtimePollutants() {
  const { segmentEmissionMap } = useEmissionsContext();
  const { t, lang } = useLanguage();
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    value?: LatestSegmentEmissionsResponse;
    error?: string;
  }>({ key: "" });
  const key = `latest:${reload}`;
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const value = await fetchLatestSegmentEmissions(
          { source_mode: "CSV_AND_LIVE" },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setResult({ key, value });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({
            key,
            error: error instanceof Error ? error.message : "error",
          });
        }
      }
    };
    const debounce = setTimeout(() => void load(), 150);
    const timer = setInterval(() => void load(), 15000);
    return () => {
      controller.abort();
      clearTimeout(debounce);
      clearInterval(timer);
    };
  }, [key, segmentEmissionMap]);
  const loading = result.key !== key;
  const loadedSummary = loading ? undefined : result.value?.summary;
  // One segment is mapped to the live camera; its WebSocket payload is fresher
  // than the polled summary, so prefer it when newer.
  const liveSegment = [...segmentEmissionMap.values()][0];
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
  const isLoading = loading && !matches;
  const rates = summary?.emissions_kg_h;
  const hasRates = Boolean(
    rates &&
    EMISSION_DEFINITIONS.some(({ key: pollutant }) => rates[pollutant] != null),
  );
  const observed = formatTimeWib(summary?.observed_at, lang);

  let content: React.ReactNode;
  if (result.error && !matches) {
    content = (
      <StateNotice
        error
        title={t("emisi.latestErrorTitle")}
        description={t("emisi.latestErrorMeta")}
        action={
          <Button
            variant="outline"
            onClick={() => setReload((value) => value + 1)}
          >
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
