"use client";

import type { CSSProperties } from "react";
import { Swatch } from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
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
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber, formatSharePercent } from "@/i18n/format";
import type { VehicleKey } from "@/types";

export interface VehicleClassRow {
  key: VehicleKey;
  labelKey: string;
  color: string;
  flow: number | null;
  vkt: number | null;
  share: number | null;
}

export default function VehicleCompositionPanel({
  classes,
  total,
  hasFlow,
  loading,
  resolving,
}: {
  classes: VehicleClassRow[];
  total: number | null;
  hasFlow: boolean;
  loading: boolean;
  resolving: boolean;
}) {
  const { t, lang } = useLanguage();

  return (
    <Panel title={t("veh.compTitle")} aria-busy={loading} divider="6xl">
      <div
        className="flex h-6 gap-0.5 overflow-hidden rounded-sm bg-muted"
        role="img"
        aria-label={t("veh.compBarAria")}
      >
        {classes.map((item) => {
          if (
            !hasFlow ||
            total == null ||
            item.flow == null ||
            item.flow <= 0
          ) {
            return null;
          }
          return (
            <span
              key={item.key}
              className="data-bar"
              style={
                {
                  "--bar-w": `${(item.flow / total) * 100}%`,
                  "--swatch": item.color,
                } as CSSProperties
              }
            />
          );
        })}
      </div>
      <Table>
        <TableCaption className="sr-only">{t("veh.caption")}</TableCaption>
        <TableHeader>
          <TableRow interactive={false}>
            <TableHead padding="none">{t("table.class")}</TableHead>
            <TableHead padding="none" className="text-right">
              <span className="block pl-1.5 @sm:px-2">
                {t("table.flow")},{" "}
                <span className="block @sm:inline">{t("unit.vehH")}</span>
              </span>
            </TableHead>
            <TableHead padding="none" className="text-right">
              <span className="block pl-1.5 @sm:px-2">
                VKT, <span className="block @sm:inline">{t("unit.kmH")}</span>
              </span>
            </TableHead>
            <TableHead padding="none" className="text-right">
              <span className="block pl-1.5 @sm:pl-0">{t("veh.share")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {classes.map((item) => (
            <TableRow key={item.key} interactive={false} numeric>
              <TableCell padding="none" className="h-11">
                <span className="flex items-center gap-1.5 @sm:gap-2.5">
                  <Swatch color={item.color} />
                  {t(item.labelKey)}
                </span>
              </TableCell>
              {[
                {
                  key: "flow",
                  value: formatLocalizedNumber(item.flow, lang, 1),
                },
                {
                  key: "vkt",
                  value: formatLocalizedNumber(item.vkt, lang, 1),
                },
                {
                  key: "share",
                  value: formatSharePercent(item.share, lang),
                },
              ].map((cell) => (
                <TableCell
                  key={cell.key}
                  padding="none"
                  leadMedium
                  className="h-11 text-right"
                >
                  <span
                    className={
                      cell.key === "share"
                        ? "block pl-1.5 @sm:pl-0"
                        : "block pl-1.5 @sm:px-2"
                    }
                  >
                    {resolving ? (
                      <Skeleton className="ml-auto h-3 w-12" />
                    ) : (
                      cell.value
                    )}
                  </span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-caption text-muted-foreground">{t("veh.method")}</p>
    </Panel>
  );
}
