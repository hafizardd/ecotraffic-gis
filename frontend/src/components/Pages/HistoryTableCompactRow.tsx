"use client";

import { memo, type CSSProperties } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import { VEHICLES } from "@/constants/vehicles";
import {
  EMPTY_VALUE,
  formatDateWib,
  formatLocalizedNumber,
  formatTimeWib,
} from "@/i18n/format";
import type { EmissionHistoryRecord, VehicleRates } from "@/types";

export function totalVkt(vkt: VehicleRates | null): number | null {
  if (!vkt) {
    return null;
  }
  const values = VEHICLES.map(({ key }) => vkt[key]).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function CompactBar({ volume }: { volume: VehicleRates | null }) {
  const hasSegments =
    volume != null && VEHICLES.some(({ key }) => volume[key] > 0);
  if (!hasSegments) {
    return <div className="my-0.5 h-0.5 w-full bg-border" aria-hidden="true" />;
  }
  return (
    <div
      className="flex h-1.5 w-full gap-px overflow-hidden"
      aria-hidden="true"
    >
      {VEHICLES.map(({ key, color }) =>
        volume[key] > 0 ? (
          <span
            key={key}
            className="data-seg"
            style={
              { "--seg-grow": volume[key], "--swatch": color } as CSSProperties
            }
          />
        ) : null,
      )}
    </div>
  );
}

export function CompactSpacer({ height }: { height: number }) {
  return (
    <tbody aria-hidden="true">
      <tr>
        <td
          colSpan={5}
          className="table-spacer"
          style={{ "--spacer-h": `${height}px` } as CSSProperties}
        />
      </tr>
    </tbody>
  );
}

export function CompactSkeletonRow() {
  return (
    <TableBody>
      <TableRow interactive={false}>
        <TableCell padding="none" className="h-12 align-top">
          <div className="pt-2.5 pr-0.5 pb-1.5 pl-4">
            <Skeleton className="h-3.5 w-10" />
            <Skeleton className="mt-1 h-3 w-11" />
          </div>
        </TableCell>
        <TableCell padding="none" className="h-12 align-top">
          <div className="px-0.5 pt-2.5 pb-1.5">
            <Skeleton className="ml-auto h-3.5 w-11" />
          </div>
        </TableCell>
        <TableCell colSpan={2} padding="none" className="h-12 align-top">
          <div className="pt-2.5 pr-1 pb-1.5 pl-0.5">
            <Skeleton className="ml-auto h-3.5 w-10" />
          </div>
        </TableCell>
        <TableCell padding="none" className="h-12 align-top">
          <div className="pt-2.5 pr-4 pb-1.5 pl-1">
            <Skeleton className="ml-auto h-3.5 w-10" />
          </div>
        </TableCell>
      </TableRow>
      <TableRow interactive={false} aria-hidden="true">
        <TableCell colSpan={4} padding="none" className="h-3 align-top">
          <div className="pr-1.5 pb-1.5 pl-4">
            <Skeleton className="h-1.5 w-full" />
          </div>
        </TableCell>
        <TableCell padding="none" rule="left" className="h-3" />
      </TableRow>
      <TableRow interactive={false}>
        {VEHICLES.map(({ key }, index) => (
          <TableCell
            key={key}
            padding="none"
            rule="bottom"
            className="h-7 align-top"
          >
            <div
              className={
                index === 0 ? "pr-0.5 pb-2.5 pl-4" : "px-0 pb-2.5 @sm:px-0.5"
              }
            >
              <Skeleton className="h-3 w-7" />
            </div>
          </TableCell>
        ))}
        <TableCell padding="none" rule="bottom-left" className="h-7 align-top">
          <div className="pr-4 pb-2.5 pl-1">
            <Skeleton className="ml-auto h-3 w-9" />
          </div>
        </TableCell>
      </TableRow>
    </TableBody>
  );
}

export const MemoCompactRow = memo(function CompactRow({
  record,
  lang,
}: {
  record: EmissionHistoryRecord;
  lang: "id" | "en";
}) {
  const volume = record.volume_per_hour ?? null;
  const timeId = `history-row-${record.id}`;
  const time = formatTimeWib(record.period_start, lang) ?? EMPTY_VALUE;

  return (
    <TableBody numeric interactive>
      <TableRow interactive={false}>
        <th
          id={timeId}
          headers="history-time"
          scope="row"
          className="h-12 text-left align-top font-normal whitespace-nowrap"
        >
          <span className="block pt-2.5 pr-0.5 pb-1.5 pl-4">
            <span className="block text-caption leading-4 font-medium text-foreground">
              {time}
            </span>
            <span className="block text-xs leading-4 text-muted-foreground">
              {formatDateWib(record.period_start, lang, false)}
            </span>
          </span>
        </th>
        <TableCell
          headers={`${timeId} history-flow`}
          padding="none"
          emphasis
          className="h-12 text-right align-top"
        >
          <span className="block px-0.5 pt-2.5 pb-1.5 text-xs leading-4 @sm:text-caption @sm:leading-4">
            {formatLocalizedNumber(record.total_vehicles_per_hour, lang, 1)}
          </span>
        </TableCell>
        <TableCell
          headers={`${timeId} history-co2eq`}
          colSpan={2}
          padding="none"
          emphasis
          className="h-12 text-right align-top"
        >
          <span className="block pt-2.5 pr-1 pb-1.5 pl-0.5 text-xs leading-4 @sm:text-caption @sm:leading-4">
            {formatLocalizedNumber(record.emissions_kg_h?.co2eq, lang, 1)}
          </span>
        </TableCell>
        <TableCell
          headers={`${timeId} history-total`}
          padding="none"
          className="h-12 text-right align-top"
        >
          <span className="block pt-2.5 pr-4 pb-1.5 pl-1 text-xs leading-4 @sm:text-caption @sm:leading-4">
            {formatLocalizedNumber(record.total_emissions_kg_h, lang, 1)}
          </span>
        </TableCell>
      </TableRow>
      <TableRow interactive={false} aria-hidden="true">
        <TableCell colSpan={4} padding="none" className="h-3 align-top">
          <div className="pr-1.5 pb-1.5 pl-4">
            <CompactBar volume={volume} />
          </div>
        </TableCell>
        <TableCell padding="none" rule="left" className="h-3" />
      </TableRow>
      <TableRow interactive={false}>
        {VEHICLES.map(({ key }, index) => (
          <TableCell
            headers={`${timeId} history-${key}`}
            key={key}
            padding="none"
            rule="bottom"
            className="h-7 align-top"
          >
            <span
              className={
                index === 0
                  ? "block pr-0.5 pb-2.5 pl-4 text-xs leading-4 text-muted-foreground"
                  : "block px-0 pb-2.5 text-xs leading-4 text-muted-foreground @sm:px-0.5"
              }
            >
              {volume
                ? formatLocalizedNumber(volume[key], lang, 0)
                : EMPTY_VALUE}
            </span>
          </TableCell>
        ))}
        <TableCell
          headers={`${timeId} history-vkt`}
          padding="none"
          rule="bottom-left"
          className="h-7 text-right align-top"
        >
          <span className="block pr-4 pb-2.5 pl-1 text-xs leading-4 text-muted-foreground">
            {formatLocalizedNumber(
              totalVkt(record.detail.vkt_km_h ?? null),
              lang,
              1,
            )}
          </span>
        </TableCell>
      </TableRow>
    </TableBody>
  );
});
