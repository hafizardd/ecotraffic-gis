"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import EmisiTrendChart from "@/components/Pages/EmisiTrendChart";
import { buildTrendChartModel } from "@/components/Pages/emisiTrendModel";
import { useLanguage } from "@/context/LanguageContext";
import { fetchEmissionTrend } from "@/services/api";
import type { EmissionKey, EmissionTrendPoint } from "@/types";

const HOUR_MS = 60 * 60_000;
const NO_DATA: EmissionTrendPoint[] = [];

/** The recorded trend an answer talks about, fixed to the time it was given. */
export default function BangJoTrend({
  series,
  until,
}: {
  series: EmissionKey[];
  until: string;
}) {
  const { t } = useLanguage();
  // The same 24 clock hours Bang Jo reads: this one and the 23 before it.
  const hour = Math.floor(Date.parse(until) / HOUR_MS);
  const from = new Date((hour - 23) * HOUR_MS).toISOString();
  const { data, isPending } = useQuery({
    queryKey: ["bangjo-trend", from, until],
    queryFn: ({ signal }) => fetchEmissionTrend({ from, to: until }, signal),
    staleTime: Infinity,
  });
  const trendData = data?.data ?? NO_DATA;
  const model = useMemo(
    () => buildTrendChartModel(trendData, series),
    [trendData, series],
  );

  // The answer stands on its own, so a missing chart is left out.
  if (!isPending && !trendData.length) {
    return null;
  }
  return (
    <figure className="flex flex-col gap-3 rounded-xl border p-4">
      <figcaption className="flex justify-between gap-4 text-caption text-muted-foreground">
        <span>
          {t("chat.trendTitle", {
            series: model.series.map((item) => item.label).join(", "),
          })}
        </span>
        <span className="shrink-0 whitespace-nowrap">{t("unit.kgH")}</span>
      </figcaption>
      <EmisiTrendChart
        trendData={trendData}
        model={model}
        resolving={isPending}
        rangeFrom={from}
        rangeTo={until}
      />
    </figure>
  );
}
