"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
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
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { fetchEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";
import { historyWindow, type HistoryPeriod } from "@/utils/emissionAnalytics";
import HistoryTable from "./HistoryTable";

const PERIODS = ["today", "7d", "30d"] as const;

export default function RiwayatPage() {
  const { t } = useLanguage();
  const [period, setPeriod] = useState<HistoryPeriod>("7d");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [customRange, setCustomRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [reload, setReload] = useState(0);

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

  const resourceKey = `${JSON.stringify(query)}:${page}:${pageSize}:${order}:${reload}`;
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchEmissionHistory(query, {
        page,
        pageSize,
        sort: "period_start",
        order,
        signal,
      }),
    [query, page, pageSize, order],
  );
  const { data, loading, error, key } = useAnalyticsResource(resourceKey, load);
  const view = key === resourceKey ? data : undefined;
  // The pager keeps the last known total so it stays put while a page loads.
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = view ? Math.min(page, totalPages) : page;
  const canEdit = Boolean(view?.total) && !loading && !error;

  function choosePeriod(next: Exclude<HistoryPeriod, "custom">) {
    setPeriod(next);
    setAnchor(new Date().getTime());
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
    setReload((value) => value + 1);
  }

  const pending = loading && !view;
  const rows = view?.data ?? [];

  let body: ReactNode;
  if (error && !view) {
    body = (
      <StateNotice
        error
        bordered
        title={t("history.errorTitle")}
        description={t("history.errorMeta")}
        className="min-h-80"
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
      <section aria-label={t("history.tableAria")} aria-busy={loading}>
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
