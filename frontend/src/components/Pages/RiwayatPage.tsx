"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import DateRangeControls from "@/components/Analytics/DateRangeControls";
import EmissionExport from "@/components/Analytics/EmissionExport";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { useUrlAnalyticsFilter } from "@/hooks/useUrlAnalyticsFilter";
import { formatLocalizedNumber, formatWindowRangeWib } from "@/i18n/format";
import { fetchEmissionHistory } from "@/services/api";
import {
  analyticsAnchor,
  historyExportFilename,
  historyExportQuery,
  historyQuery,
} from "@/utils/emissionAnalytics";
import HistoryTable from "./HistoryTable";

const HISTORY_PAGE_SIZE = 25;
const SKELETON_ROWS = 8;

export default function RiwayatPage() {
  const { t, lang } = useLanguage();
  const { filter, setFilter } = useUrlAnalyticsFilter();
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const sentinelRef = useRef<HTMLDivElement>(null);

  const {
    data,
    isPending,
    isFetching,
    isFetchingNextPage,
    isPlaceholderData,
    isError,
    isFetchNextPageError,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey: ["emission-history", filter, order],
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      fetchEmissionHistory(historyQuery(filter, analyticsAnchor(Date.now())), {
        cursor: pageParam,
        pageSize: HISTORY_PAGE_SIZE,
        order,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.has_more ? lastPage.next_cursor : undefined,
  });

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (
      !sentinel ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      {
        root: sentinel.closest("main"),
        rootMargin: "200px 0px",
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const rows = data?.pages.flatMap((page) => page.data) ?? [];
  const loadedPage = data?.pages[0];
  const isFiltered = Boolean(
    (filter.from && filter.to) || filter.timeRange !== "newest",
  );
  const canExport =
    rows.length > 0 && !isPending && !isError && !isPlaceholderData;

  const rangeSummary = useMemo(() => {
    if (filter.from && filter.to) {
      return `${formatWindowRangeWib(filter.from, filter.to, lang)} WIB`;
    }
    return t(`range.window.${filter.timeRange}`);
  }, [filter.from, filter.to, filter.timeRange, lang, t]);

  const exportFilename = useMemo(
    () => historyExportFilename(filter, lang, "csv"),
    [filter, lang],
  );

  const resolveExportQuery = useCallback(
    () =>
      historyExportQuery(filter, analyticsAnchor(Date.now()), {
        from: loadedPage?.from ?? null,
        to: loadedPage?.to ?? null,
      }),
    [filter, loadedPage?.from, loadedPage?.to],
  );

  const toggleOrder = useCallback(() => {
    setOrder((value) => (value === "asc" ? "desc" : "asc"));
  }, []);

  let footerStatus: ReactNode = null;
  if (isFetchingNextPage) {
    footerStatus = (
      <span role="status" className="inline-flex items-center gap-2">
        <Spinner aria-hidden="true" />
        {t("history.loadingMore")}
      </span>
    );
  } else if (isFetchNextPageError) {
    footerStatus = (
      <div role="alert" className="flex items-center gap-3">
        <span className="text-destructive">{t("history.loadMoreError")}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void fetchNextPage()}
        >
          {t("action.retry")}
        </Button>
      </div>
    );
  } else if (!hasNextPage) {
    footerStatus = <span>{t("history.allLoaded")}</span>;
  }

  let body: ReactNode;
  if (isError && !data) {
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
  } else if (!isPending && !rows.length) {
    body = (
      <StateNotice
        bordered
        title={t(
          isFiltered ? "history.emptyFilteredTitle" : "history.emptyTitle",
        )}
        description={t(
          isFiltered ? "history.emptyFilteredMeta" : "history.emptyMeta",
        )}
        className="min-h-80"
        action={
          isFiltered ? (
            <Button
              variant="outline"
              onClick={() =>
                setFilter({ timeRange: "newest", from: null, to: null })
              }
            >
              {t("history.showAll")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    body = (
      <section aria-label={t("history.tableAria")} aria-busy={isFetching}>
        <HistoryTable
          rows={rows}
          pending={isPending}
          pageSize={SKELETON_ROWS}
          order={order}
          onToggleOrder={toggleOrder}
        />
        {rows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-3 text-caption text-muted-foreground tabular-nums md:px-6">
            <span>
              {t("history.loadedCount", {
                count: formatLocalizedNumber(rows.length, lang, 0),
              })}
            </span>
            <div className="flex items-center gap-3">{footerStatus}</div>
          </div>
        ) : null}
        <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      </section>
    );
  }

  return (
    <>
      <PageHeader title={t("nav.riwayat")}>
        <DateRangeControls filter={filter} onChange={setFilter} />
        <div className="flex gap-2 @3xl:ml-auto">
          <EmissionExport
            resolveQuery={resolveExportQuery}
            order={order}
            rangeSummary={rangeSummary}
            filename={exportFilename}
            disabled={!canExport}
          />
        </div>
      </PageHeader>
      {body}
    </>
  );
}
