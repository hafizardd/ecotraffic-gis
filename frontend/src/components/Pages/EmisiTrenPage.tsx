"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import AnalyticsFilters from "@/components/Analytics/AnalyticsFilters";
import RealtimePollutants from "@/components/Analytics/RealtimePollutants";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { ORDERED_POLLUTANTS } from "@/constants/emissions";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import { formatWindowRangeWib } from "@/i18n/format";
import { fetchEmissionTrend, fetchPollutantComposition } from "@/services/api";
import { buildPeakSummary } from "@/utils/emissionAnalytics";
import EmisiCompositionPanel from "./EmisiCompositionPanel";
import EmisiPeakPanel from "./EmisiPeakPanel";
import EmisiTrendPanel from "./EmisiTrendPanel";

export default function EmisiTrenPage() {
  const { filter, query } = useEmissionAnalytics();
  const { t, lang } = useLanguage();
  const { data, isFetching, isPending, isError, refetch } = useQuery({
    queryKey: ["emission-trend-and-composition", query],
    queryFn: async ({ signal }) => {
      const [trend, composition] = await Promise.all([
        fetchEmissionTrend(query, signal),
        fetchPollutantComposition(query, signal),
      ]);
      return { trend, composition };
    },
    placeholderData: keepPreviousData,
  });

  const resolving = isPending && !data;
  const trendData = data?.trend.data ?? [];
  const compositionData = data?.composition.data ?? [];
  const compositionByKey = new Map(
    compositionData.map((item) => [item.key, item.kg_h]),
  );
  const totalMass = ORDERED_POLLUTANTS.reduce((sum, { key }) => {
    const value = compositionByKey.get(key);
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? sum + value
      : sum;
  }, 0);
  const summary = buildPeakSummary(trendData, data?.trend.bucket);
  const rangeFrom = query.from ?? data?.trend.from ?? null;
  const rangeTo = query.to ?? data?.trend.to ?? null;
  const windowLabel =
    filter.from && filter.to
      ? formatWindowRangeWib(filter.from, filter.to, lang)
      : t(`range.window.${filter.timeRange}`);
  const failed = Boolean(!data && isError);
  const retryButton = (
    <Button variant="outline" onClick={() => void refetch()}>
      {t("action.retry")}
    </Button>
  );

  return (
    <>
      <PageHeader title={t("nav.emisi")}>
        <AnalyticsFilters />
      </PageHeader>
      <RealtimePollutants />
      <EmisiTrendPanel
        trendData={trendData}
        bucket={data?.trend.bucket}
        hasData={Boolean(data)}
        loading={isFetching}
        resolving={resolving}
        failed={failed}
        rangeFrom={rangeFrom}
        rangeTo={rangeTo}
        windowLabel={windowLabel}
        retryButton={retryButton}
      />
      <div className="@4xl:grid @4xl:grid-cols-2">
        <EmisiCompositionPanel
          compositionByKey={compositionByKey}
          totalMass={totalMass}
          loading={isFetching}
          resolving={resolving}
          failed={failed}
          retryButton={retryButton}
        />
        <EmisiPeakPanel
          summary={summary}
          loading={isFetching}
          resolving={resolving}
          failed={failed}
          retryButton={retryButton}
        />
      </div>
    </>
  );
}
