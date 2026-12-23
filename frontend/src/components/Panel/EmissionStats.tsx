"use client";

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
import { ORDERED_POLLUTANTS } from "@/constants/emissions";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { formatG, formatKg, formatTimeWib } from "@/i18n/format";
import { emissionReading, finiteNumber } from "./emissionReading";

export default function EmissionStats({
  cameraId,
}: {
  cameraId: string | null;
}) {
  const { emissionMap, connectionStatus } = useEmissionsContext();
  const { t, lang } = useLanguage();
  const liveEmission =
    (cameraId ? emissionMap.get(cameraId) : null) ??
    emissionMap.values().next().value ??
    null;
  const reading = liveEmission ? emissionReading(liveEmission) : null;
  const waiting = !liveEmission && connectionStatus !== "disconnected";
  const observed = formatTimeWib(liveEmission?.timestamp, lang);

  return (
    <Panel
      title={t("live.emis.title")}
      aside={observed && `${observed} WIB`}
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
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-8 px-0">{t("table.pollutant")}</TableHead>
              <TableHead className="h-8 px-0 text-right">
                {t("unit.gmin")}
              </TableHead>
              <TableHead className="h-8 px-0 text-right">
                {t("unit.kgH")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ORDERED_POLLUTANTS.map(({ key, label, field, hourlyField }) => (
              <TableRow
                key={key}
                className="tabular-nums first:font-medium hover:bg-transparent"
              >
                <TableCell className="h-9 px-0">
                  <span className="flex items-center gap-2.5">
                    <Swatch color={`var(--c-${key})`} />
                    {label}
                  </span>
                </TableCell>
                {[
                  { id: field, format: formatG },
                  { id: hourlyField, format: formatKg },
                ].map((column) => (
                  <TableCell key={column.id} className="h-9 px-0 text-right">
                    {reading ? (
                      column.format(finiteNumber(reading[column.id]), lang)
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
