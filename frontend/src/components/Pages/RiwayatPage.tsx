"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import EmissionBulkDelete from "@/components/Analytics/EmissionBulkDelete";
import EmissionExport from "@/components/Analytics/EmissionExport";
import HistoryPagination from "@/components/Analytics/HistoryPagination";
import RangePicker, {
  type DateRange,
} from "@/components/Analytics/RangePicker";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { fetchEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";
import { historyWindow, type HistoryPeriod } from "@/utils/emissionAnalytics";
import HistoryTable from "./HistoryTable";

const PERIODS = ["today", "7d", "30d"] as const;

export default function RiwayatPage() {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<HistoryPeriod>("7d");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [customRange, setCustomRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const [order, setOrder] = useState<"asc" | "desc">("desc");

  const applied = useMemo(() => {
    if (period === "custom" && customRange) {
      return customRange;
    }
    return historyWindow(period === "custom" ? "7d" : period, anchor);
  }, [period, customRange, anchor]);

  const query: AnalyticsQuery = useMemo(
    () => ({
      source_mode: "CSV_AND_LIVE",
      from: applied.from,
      to: applied.to,
    }),
    [applied.from, applied.to],
  );

  const { data, isFetching, isPlaceholderData, isPending, isError, refetch } =
    useQuery({
      queryKey: ["emission-history", query, page, pageSize, order],
      queryFn: ({ signal }) =>
        fetchEmissionHistory(query, {
          page,
          pageSize,
          sort: "period_start",
          order,
          signal,
        }),
      placeholderData: keepPreviousData,
    });

  const view = isPlaceholderData ? undefined : data;
  // The pager keeps the last known total so it stays put while a page loads.
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = view ? Math.min(page, totalPages) : page;
  const canEdit = Boolean(view?.total) && !isFetching && !isError;

  function choosePeriod(next: Exclude<HistoryPeriod, "custom">) {
    setPeriod(next);
    setAnchor(Date.now());
    setPage(1);
  }
  function applyCustom(range: DateRange) {
    setCustomRange(range);
    setPeriod("custom");
    setPage(1);
  }
  function toggleOrder() {
    setOrder((value) => (value === "asc" ? "desc" : "asc"));
    setPage(1);
  }
  function handleDeleted() {
    setPage(1);
    void queryClient.invalidateQueries({ queryKey: ["emission-history"] });
  }

  const pending = (isPending || isPlaceholderData) && !view;
  const rows = view?.data ?? [];

  let body: ReactNode;
  if (isError && !view) {
    body = (
      <StateNotice
        error
        bordered
        title={t("history.errorTitle")}
        description={t("history.errorMeta")}
        className="min-h-80"
        action={
          <Button variant="outline" onClick={() => void refetch()}>
            {t("action.retry")}
          </Button>
        }
      />
    );
  } else if (!pending && !rows.length) {
    body = (
      <StateNotice
        bordered
        title={t("history.emptyTitle")}
        description={t("history.emptyMeta")}
        className="min-h-80"
        action={
          period !== "30d" && (
            <Button variant="outline" onClick={() => choosePeriod("30d")}>
              {t("history.expand30")}
            </Button>
          )
        }
      />
    );
  } else {
    body = (
      <section aria-label={t("history.tableAria")} aria-busy={isFetching}>
        <HistoryTable
          rows={rows}
          pending={pending}
          pageSize={pageSize}
          order={order}
          onToggleOrder={toggleOrder}
        />
        {data ? (
          <HistoryPagination
            displayedCount={(view ?? data).data.length}
            total={total}
            pageSize={pageSize}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            page={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        ) : null}
      </section>
    );
  }

  return (
    <>
      <PageHeader title={t("nav.riwayat")}>
        <SegmentedControl
          aria-label={t("history.period")}
          value={period === "custom" ? null : period}
          onValueChange={(value) => {
            if (value) {
              choosePeriod(value);
            }
          }}
        >
          {PERIODS.map((value) => (
            <SegmentedControlItem key={value} value={value}>
              {t(`history.${value}`)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <RangePicker
          value={period === "custom" ? customRange : null}
          onApply={applyCustom}
        />
        <div className="flex gap-2 @3xl:ml-auto">
          <EmissionExport query={query} disabled={!canEdit} />
          <EmissionBulkDelete
            query={query}
            page={currentPage}
            pageSize={pageSize}
            totalPages={totalPages}
            sort="period_start"
            order={order}
            onDeleted={handleDeleted}
            disabled={!canEdit}
          />
        </div>
      </PageHeader>
      {body}
    </>
  );
}
