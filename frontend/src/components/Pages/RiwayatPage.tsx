"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import EmissionBulkDelete from "@/components/Analytics/EmissionBulkDelete";
import EmissionExport from "@/components/Analytics/EmissionExport";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber } from "@/i18n/format";
import { fetchEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";
import HistoryTable from "./HistoryTable";

const HISTORY_PAGE_SIZE = 25;
const SKELETON_ROWS = 8;
const ALL_HISTORY_QUERY: AnalyticsQuery = { newest: true };

export default function RiwayatPage() {
  const { t, lang } = useLanguage();
  const queryClient = useQueryClient();
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const sentinelRef = useRef<HTMLDivElement>(null);

  const {
    data,
    isPending,
    isFetching,
    isFetchingNextPage,
    isError,
    isFetchNextPageError,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey: ["emission-history", order],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchEmissionHistory(
        {},
        {
          cursor: pageParam,
          pageSize: HISTORY_PAGE_SIZE,
          order,
          signal,
        },
      ),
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
  const canEdit = rows.length > 0 && !isPending && !isError;

  const toggleOrder = useCallback(() => {
    setOrder((value) => (value === "asc" ? "desc" : "asc"));
  }, []);
  const handleDeleted = useCallback(() => {
    void queryClient.resetQueries({ queryKey: ["emission-history"] });
  }, [queryClient]);

  let footerStatus: ReactNode;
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
  } else if (hasNextPage) {
    footerStatus = (
      <Button variant="outline" size="sm" onClick={() => void fetchNextPage()}>
        {t("history.loadMore")}
      </Button>
    );
  } else {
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
        title={t("history.emptyTitle")}
        description={t("history.emptyMeta")}
        className="min-h-80"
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
        <div className="flex gap-2 @3xl:ml-auto">
          <EmissionExport query={ALL_HISTORY_QUERY} disabled={!canEdit} />
          <EmissionBulkDelete
            query={ALL_HISTORY_QUERY}
            page={1}
            pageSize={HISTORY_PAGE_SIZE}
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
