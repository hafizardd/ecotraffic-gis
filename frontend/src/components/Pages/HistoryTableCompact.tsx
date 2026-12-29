"use client";

import type { CSSProperties } from "react";
import {
  Table,
  TableCaption,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { VEHICLES } from "@/constants/vehicles";
import { useLanguage } from "@/context/LanguageContext";
import type { EmissionHistoryRecord } from "@/types";
import HistorySortButton from "./HistorySortButton";
import {
  CompactSkeletonRow,
  CompactSpacer,
  MemoCompactRow,
} from "./HistoryTableCompactRow";

export default function CompactHistoryTable({
  rows,
  pending,
  skeletonIds,
  start,
  end,
  topSpace,
  bottomSpace,
  order,
  onToggleOrder,
}: {
  rows: EmissionHistoryRecord[];
  pending: boolean;
  skeletonIds: string[];
  start: number;
  end: number;
  topSpace: number;
  bottomSpace: number;
  order: "asc" | "desc";
  onToggleOrder: () => void;
}) {
  const { t, lang } = useLanguage();
  const visibleRows = rows.slice(start, end);

  return (
    <Table scrollable={false} separate className="table-fixed">
      <TableCaption className="sr-only">{t("history.caption")}</TableCaption>
      <colgroup>
        <col className="w-1/5" />
        <col className="w-1/4" />
        <col className="w-4/25" />
        <col className="w-4/25" />
        <col className="w-23/100" />
      </colgroup>
      <TableHeader sticky>
        <TableRow interactive={false}>
          <TableHead
            id="history-time"
            scope="col"
            aria-sort={order === "asc" ? "ascending" : "descending"}
            padding="none"
            className="h-11 align-bottom"
          >
            <span className="block pt-1.5 pr-0.5 pb-1 pl-4">
              <HistorySortButton
                order={order}
                onToggle={onToggleOrder}
                compact
              />
            </span>
          </TableHead>
          <TableHead
            id="history-flow"
            scope="col"
            padding="none"
            className="h-11 text-right align-bottom"
          >
            <span className="block px-0.5 pt-1.5 pb-1 text-xs leading-4">
              <span className="block">{t("table.flow")}</span>
              <span className="block text-xs leading-3.5 text-muted-foreground">
                {t("unit.vehH")}
              </span>
            </span>
          </TableHead>
          <TableHead
            id="history-co2eq"
            scope="col"
            colSpan={2}
            padding="none"
            className="h-11 text-right align-bottom"
          >
            <span className="block pt-1.5 pr-1 pb-1 pl-0.5 text-xs leading-4">
              <span className="block">CO₂eq</span>
              <span className="block text-xs leading-3.5 text-muted-foreground">
                {t("unit.kgH")}
              </span>
            </span>
          </TableHead>
          <TableHead
            id="history-total"
            scope="col"
            padding="none"
            className="h-11 text-right align-bottom"
          >
            <span className="block pt-1.5 pr-4 pb-1 pl-1 text-xs leading-4">
              <span className="block">{t("table.total")}</span>
              <span className="block text-xs leading-3.5 text-muted-foreground">
                {t("unit.kgH")}
              </span>
            </span>
          </TableHead>
        </TableRow>
        <TableRow interactive={false}>
          {VEHICLES.map((vehicle, index) => (
            <TableHead
              key={vehicle.key}
              id={`history-${vehicle.key}`}
              scope="col"
              padding="none"
              rule="strong"
              className="h-6 align-middle"
            >
              <span
                className={
                  index === 0
                    ? "flex items-center gap-1 pr-0.5 pb-1.5 pl-4 text-xs leading-4"
                    : "flex items-center gap-1 px-0 pb-1.5 text-xs leading-4 @sm:px-0.5"
                }
              >
                <span
                  aria-hidden="true"
                  className="data-swatch size-1.5 shrink-0"
                  style={{ "--swatch": vehicle.color } as CSSProperties}
                />
                {t(vehicle.labelKey)}
              </span>
            </TableHead>
          ))}
          <TableHead
            id="history-vkt"
            scope="col"
            padding="none"
            rule="strong"
            className="h-6 text-right align-middle"
          >
            <span className="block pr-4 pb-1.5 pl-1 text-xs leading-4">
              VKT<span className="sr-only">, {t("unit.kmH")}</span>
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      {pending ? (
        skeletonIds.map((id) => <CompactSkeletonRow key={id} />)
      ) : (
        <>
          {topSpace > 0 ? <CompactSpacer height={topSpace} /> : null}
          {visibleRows.map((record) => (
            <MemoCompactRow key={record.id} record={record} lang={lang} />
          ))}
          {bottomSpace > 0 ? <CompactSpacer height={bottomSpace} /> : null}
        </>
      )}
    </Table>
  );
}
