"use client";

import { memo, useMemo, useRef, type CSSProperties } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Swatch } from "@/components/charts/theme";
import { Skeleton } from "@/components/ui/skeleton";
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
import {
  EMPTY_VALUE,
  formatDateWib,
  formatLocalizedNumber,
  formatTimeWib,
} from "@/i18n/format";
import type { EmissionHistoryRecord, VehicleRates } from "@/types";
import { useHistoryVirtual } from "./useHistoryVirtual";

function totalVkt(vkt: VehicleRates | null): number | null {
  if (!vkt) {
    return null;
  }
  const values = VEHICLES.map(({ key }) => vkt[key]).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function Composition({ volume }: { volume: VehicleRates | null }) {
  const { lang } = useLanguage();
  if (!volume) {
    return EMPTY_VALUE;
  }
  return (
    <div className="w-72">
      <div className="flex h-1.5 gap-px overflow-hidden" aria-hidden="true">
        {VEHICLES.map(({ key, color }) =>
          volume[key] > 0 ? (
            <span
              key={key}
              className="data-seg"
              style={
                {
                  "--seg-grow": volume[key],
                  "--swatch": color,
                } as CSSProperties
              }
            />
          ) : null,
        )}
      </div>
      <div className="mt-1.5 grid grid-cols-vehicles gap-2 text-caption">
        {VEHICLES.map(({ key }) => (
          <span key={key}>{formatLocalizedNumber(volume[key], lang, 0)}</span>
        ))}
      </div>
    </div>
  );
}

function SkeletonRow() {
  return (
    <TableRow interactive={false}>
      <TableCell padding="bleed-start">
        <Skeleton className="h-3 w-32" />
      </TableCell>
      <TableCell>
        <Skeleton className="ml-auto h-3 w-12" />
      </TableCell>
      <TableCell>
        <Skeleton className="h-3 w-72" />
      </TableCell>
      <TableCell>
        <Skeleton className="ml-auto h-3 w-12" />
      </TableCell>
      <TableCell>
        <Skeleton className="ml-auto h-3 w-14" />
      </TableCell>
      <TableCell padding="bleed-end">
        <Skeleton className="ml-auto h-3 w-14" />
      </TableCell>
    </TableRow>
  );
}

function SpacerRow({ height }: { height: number }) {
  return (
    <tr aria-hidden="true">
      <td
        colSpan={6}
        className="table-spacer"
        style={{ "--spacer-h": `${height}px` } as CSSProperties}
      />
    </tr>
  );
}

const MemoHistoryRow = memo(function HistoryDataRow({
  record,
  lang,
}: {
  record: EmissionHistoryRecord;
  lang: "id" | "en";
}) {
  return (
    <TableRow>
      <TableCell padding="bleed-start">
        <span className="font-medium">
          {formatDateWib(record.period_start, lang)}
        </span>
        <span className="ml-2 text-muted-foreground">
          {formatTimeWib(record.period_start, lang)} WIB
        </span>
      </TableCell>
      <TableCell emphasis className="text-right">
        {formatLocalizedNumber(record.total_vehicles_per_hour, lang, 1)}
      </TableCell>
      <TableCell>
        <Composition volume={record.volume_per_hour ?? null} />
      </TableCell>
      <TableCell className="text-right">
        {formatLocalizedNumber(
          totalVkt(record.detail.vkt_km_h ?? null),
          lang,
          1,
        )}
      </TableCell>
      <TableCell emphasis className="text-right">
        {formatLocalizedNumber(record.emissions_kg_h?.co2eq, lang, 1)}
      </TableCell>
      <TableCell padding="bleed-end" className="text-right">
        {formatLocalizedNumber(record.total_emissions_kg_h, lang, 1)}
      </TableCell>
    </TableRow>
  );
});

function HistoryTable({
  rows,
  pending,
  pageSize,
  order,
  onToggleOrder,
}: {
  rows: EmissionHistoryRecord[];
  pending: boolean;
  pageSize: number;
  order: "asc" | "desc";
  onToggleOrder: () => void;
}) {
  const { t, lang } = useLanguage();
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const { start, end, topSpace, bottomSpace } = useHistoryVirtual(
    bodyRef,
    pending ? 0 : rows.length,
  );
  const skeletonIds = useMemo(
    () => Array.from({ length: pageSize }, (_, i) => `sk-${i + 1}`),
    [pageSize],
  );
  const visibleRows = rows.slice(start, end);

  return (
    <Table bordered className="min-w-258 table-fixed">
      <TableCaption className="sr-only">{t("history.caption")}</TableCaption>
      <TableHeader>
        <TableRow interactive={false}>
          <TableHead
            aria-sort={order === "asc" ? "ascending" : "descending"}
            padding="bleed-start"
            className="w-53 pointer-coarse:h-11"
          >
            <button
              type="button"
              className="relative -mx-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-foreground transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5"
              aria-label={t("history.sortTime")}
              onClick={onToggleOrder}
            >
              {t("table.time")}
              {order === "asc" ? (
                <ArrowUp className="size-3.5" aria-hidden="true" />
              ) : (
                <ArrowDown className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </TableHead>
          <TableHead className="w-33 text-right">
            {t("table.flow")}, {t("unit.vehH")}
          </TableHead>
          <TableHead className="w-80">
            <span className="sr-only">{t("table.composition")}: </span>
            <span className="grid w-72 grid-cols-vehicles gap-2">
              {VEHICLES.map((vehicle) => (
                <span key={vehicle.key} className="flex items-center gap-1.5">
                  <Swatch color={vehicle.color} />
                  {t(vehicle.labelKey)}
                </span>
              ))}
            </span>
          </TableHead>
          <TableHead className="text-right">VKT, {t("unit.kmH")}</TableHead>
          <TableHead className="text-right">CO₂eq, {t("unit.kgH")}</TableHead>
          <TableHead padding="bleed-end" className="w-33 text-right">
            {t("table.total")}, {t("unit.kgH")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody ref={bodyRef} numeric>
        {pending ? (
          skeletonIds.map((id) => <SkeletonRow key={id} />)
        ) : (
          <>
            {topSpace > 0 ? <SpacerRow height={topSpace} /> : null}
            {visibleRows.map((record) => (
              <MemoHistoryRow key={record.id} record={record} lang={lang} />
            ))}
            {bottomSpace > 0 ? <SpacerRow height={bottomSpace} /> : null}
          </>
        )}
      </TableBody>
    </Table>
  );
}

export default memo(HistoryTable);
