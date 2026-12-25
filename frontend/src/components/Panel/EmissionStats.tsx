"use client";

import { memo } from "react";
import { Swatch } from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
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
import { ORDERED_EMISSIONS } from "@/constants/emissions";
import { useLanguage } from "@/context/LanguageContext";
import { formatG, formatKg, formatTimeWib } from "@/i18n/format";
import type { EmissionUpdate } from "@/types";
import { emissionReading, readEmissionRate } from "./emissionReading";

function EmissionStats({
  emission,
  waiting,
}: {
  emission: EmissionUpdate | null;
  waiting: boolean;
}) {
  const { t, lang } = useLanguage();
  const reading = emission ? emissionReading(emission) : null;
  const observed = formatTimeWib(emission?.timestamp, lang);

  return (
    <Panel
      title={t("live.emis.title")}
      aside={observed ? `${observed} WIB` : null}
      aria-busy={waiting}
    >
      {!reading && !waiting ? (
        <StateNotice
          title={t("live.emis.emptyTitle")}
          description={t("live.emis.emptyMeta")}
        />
      ) : (
        <Table className="table-fixed">
          <TableCaption className="sr-only">
            {t("live.emis.caption")}
          </TableCaption>
          <TableHeader>
            <TableRow interactive={false}>
              <TableHead padding="none" className="h-8">
                {t("table.pollutant")}
              </TableHead>
              <TableHead padding="none" className="h-8 text-right">
                {t("unit.gmin")}
              </TableHead>
              <TableHead padding="none" className="h-8 text-right">
                {t("unit.kgH")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ORDERED_EMISSIONS.map(({ key, label, field, hourlyField }) => (
              <TableRow key={key} interactive={false} numeric leadMedium>
                <TableCell padding="none" className="h-9">
                  <span className="flex items-center gap-2.5">
                    <Swatch color={`var(--c-${key})`} />
                    {label}
                  </span>
                </TableCell>
                {[
                  { id: field, format: formatG },
                  { id: hourlyField, format: formatKg },
                ].map((column) => (
                  <TableCell
                    key={column.id}
                    padding="none"
                    className="h-9 text-right"
                  >
                    {reading ? (
                      column.format(readEmissionRate(reading, column.id), lang)
                    ) : (
                      <Skeleton className="ml-auto h-3 w-12" />
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

export default memo(EmissionStats);
