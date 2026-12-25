"use client";

import { memo } from "react";
import { type EmissionUpdate } from "@/types";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { VEHICLES } from "@/constants/vehicles";
import { useLanguage } from "@/context/LanguageContext";
import {
  EMPTY_VALUE,
  formatLocalizedNumber,
  formatTimeWib,
} from "@/i18n/format";
import type { LiveFrameReading } from "@/utils/liveOverlay";
import { finiteNumber, vehicleCounts } from "./emissionReading";

function formatVehicleValue(
  raw: number | null,
  isInstant: boolean,
  lang: "id" | "en",
): string {
  if (raw == null) {
    return EMPTY_VALUE;
  }
  if (isInstant) {
    return String(Math.round(raw));
  }
  return formatLocalizedNumber(raw, lang, 1);
}

function VehicleCount({
  emission,
  syncedReading = null,
  unavailable = false,
}: {
  emission: EmissionUpdate | null;
  syncedReading?: LiveFrameReading | null;
  unavailable?: boolean;
}) {
  const { t, lang } = useLanguage();
  const hasReading = Boolean(syncedReading || emission);
  const counts = syncedReading
    ? syncedReading.occupancy
    : vehicleCounts(emission);
  const isInstant = Boolean(
    syncedReading || (emission?.source === "tracking" && emission.occupancy),
  );
  const observed = syncedReading
    ? formatTimeWib(syncedReading.filmedAtMs, lang)
    : formatTimeWib(emission?.timestamp, lang);

  return (
    <Panel
      title={t("live.veh.title")}
      aside={observed ? `${observed} WIB` : null}
      aria-busy={!hasReading && !unavailable}
    >
      {!hasReading && unavailable ? (
        <StateNotice
          title={t("live.veh.emptyTitle")}
          description={t("live.veh.emptyMeta")}
        />
      ) : (
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border @2xl:grid-cols-4 @5xl:grid-cols-2">
          {VEHICLES.map(({ key, labelKey }) => {
            const raw = finiteNumber(counts?.[key]);
            return (
              <div key={key} className="bg-background p-4">
                <dt className="text-caption text-muted-foreground">
                  {t(labelKey)}
                </dt>
                <dd className="mt-2 font-heading text-3xl font-medium tabular-nums">
                  {!hasReading ? (
                    <Skeleton className="inline-block h-cap w-10" />
                  ) : (
                    formatVehicleValue(raw, isInstant, lang)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </Panel>
  );
}

export default memo(VehicleCount);
