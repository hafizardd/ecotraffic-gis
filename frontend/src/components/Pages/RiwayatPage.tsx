"use client";
import { useCallback, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import EmissionBulkDelete from "@/components/Analytics/EmissionBulkDelete";
import EmissionExport from "@/components/Analytics/EmissionExport";
import HistoryPagination from "@/components/Analytics/HistoryPagination";
import RangePicker, {
  type DateRange,
} from "@/components/Analytics/RangePicker";
import { Swatch } from "@/components/charts/theme";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Button } from "@/components/ui/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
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
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import {
  EMPTY_VALUE,
  formatDateWib,
  formatLocalizedNumber,
  formatTimeWib,
} from "@/i18n/format";
import { fetchEmissionHistory } from "@/services/api";
import type { AnalyticsQuery, VehicleRates } from "@/types";
import { historyWindow, type HistoryPeriod } from "@/utils/emissionAnalytics";

const PERIODS = ["today", "7d", "30d"] as const;

function totalVkt(vkt: VehicleRates | null): number | null {
  if (!vkt) return null;
  const values = VEHICLES.map(({ key }) => vkt[key]).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function Composition({ volume }: { volume: VehicleRates | null }) {
  const { lang } = useLanguage();
  if (!volume) return EMPTY_VALUE;
  return (
    <div className="w-72">
      <div className="flex h-1.5 gap-px overflow-hidden" aria-hidden="true">
        {VEHICLES.map(({ key, color }) =>
          volume[key] > 0 ? (
            <span
              key={key}
              style={{ flexGrow: volume[key], background: color }}
            />
          ) : null,
        )}
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-2 text-caption">
        {VEHICLES.map(({ key }) => (
          <span key={key}>{formatLocalizedNumber(volume[key], lang, 0)}</span>
        ))}
      </div>
    </div>
  );
}

export default function RiwayatPage() {
  const { t, lang } = useLanguage();
  const [period, setPeriod] = useState<HistoryPeriod>("7d");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [customRange, setCustomRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [reload, setReload] = useState(0);

  const applied = useMemo(() => {
    if (period === "custom" && customRange) return customRange;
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

  return (
    <>
      <PageHeader title={t("nav.riwayat")}>
        <SegmentedControl
          aria-label={t("history.period")}
          value={period === "custom" ? null : period}
          onValueChange={(value) => {
            if (value) choosePeriod(value);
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
      {error && !view ? (
        <StateNotice
          error
          title={t("history.errorTitle")}
          description={t("history.errorMeta")}
          className="min-h-80 border-b"
          action={
            <Button
              variant="outline"
              onClick={() => setReload((value) => value + 1)}
            >
              {t("action.retry")}
            </Button>
          }
        />
      ) : !pending && !rows.length ? (
        <StateNotice
          title={t("history.emptyTitle")}
          description={t("history.emptyMeta")}
          className="min-h-80 border-b"
          action={
            period !== "30d" && (
              <Button variant="outline" onClick={() => choosePeriod("30d")}>
                {t("history.expand30")}
              </Button>
            )
          }
        />
      ) : (
        <section aria-label={t("history.tableAria")} aria-busy={loading}>
          <Table className="min-w-240 table-fixed border-b *:[tr]:last:border-b">
            <TableCaption className="sr-only">
              {t("history.caption")}
            </TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead
                  aria-sort={order === "asc" ? "ascending" : "descending"}
                  className="w-56 md:pl-6"
                >
                  <button
                    type="button"
                    className="-mx-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-foreground transition-colors duration-150 hover:bg-accent"
                    aria-label={t("history.sortTime")}
                    onClick={toggleOrder}
                  >
                    {t("table.time")}
                    {order === "asc" ? (
                      <ArrowUp className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                </TableHead>
                <TableHead className="text-right">
                  {t("table.flow")}, {t("unit.vehH")}
                </TableHead>
                <TableHead className="w-80">
                  <span className="sr-only">{t("table.composition")}: </span>
                  <span className="grid w-72 grid-cols-4 gap-2">
                    {VEHICLES.map((vehicle) => (
                      <span
                        key={vehicle.key}
                        className="flex items-center gap-1.5"
                      >
                        <Swatch color={vehicle.color} />
                        {t(vehicle.labelKey)}
                      </span>
                    ))}
                  </span>
                </TableHead>
                <TableHead className="text-right">
                  VKT, {t("unit.kmH")}
                </TableHead>
                <TableHead className="text-right">
                  CO₂, {t("unit.kgH")}
                </TableHead>
                <TableHead className="text-right md:pr-6">
                  {t("table.total")}, {t("unit.kgH")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular-nums">
              {pending
                ? Array.from({ length: pageSize }, (_, row) => (
                    <TableRow key={row} className="hover:bg-transparent">
                      {["w-32", "w-12", "w-72", "w-12", "w-14", "w-14"].map(
                        (width, cell) => (
                          <TableCell
                            key={cell}
                            className={cell === 0 ? "md:pl-6" : undefined}
                          >
                            <Skeleton
                              className={`h-3 ${width} ${cell === 0 || cell === 2 ? "" : "ml-auto"}`}
                            />
                          </TableCell>
                        ),
                      )}
                    </TableRow>
                  ))
                : rows.map((record) => (
                    <TableRow key={record.id}>
                      <TableCell className="md:pl-6">
                        <span className="font-medium">
                          {formatDateWib(record.period_start, lang)}
                        </span>
                        <span className="ml-2 text-muted-foreground">
                          {formatTimeWib(record.period_start, lang)} WIB
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatLocalizedNumber(
                          record.total_vehicles_per_hour,
                          lang,
                          1,
                        )}
                      </TableCell>
                      <TableCell>
                        <Composition volume={record.volume_per_hour} />
                      </TableCell>
                      <TableCell className="text-right">
                        {formatLocalizedNumber(
                          totalVkt(record.detail.vkt_km_h),
                          lang,
                          1,
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatLocalizedNumber(
                          record.emissions_kg_h?.co2,
                          lang,
                          1,
                        )}
                      </TableCell>
                      <TableCell className="text-right md:pr-6">
                        {formatLocalizedNumber(
                          record.total_emissions_kg_h,
                          lang,
                          1,
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
          {data && (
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
          )}
        </section>
      )}
    </>
  );
}
