"use client";

import { EmissionUpdate } from "@/types";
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
import { finiteNumber, vehicleCounts } from "./emissionReading";

export default function VehicleCount({
  emission,
  unavailable = false,
}: {
  emission: EmissionUpdate | null;
  unavailable?: boolean;
}) {
  const { t, lang } = useLanguage();
  const counts = vehicleCounts(emission);
  const isInstant = emission?.source === "tracking" && !!emission.occupancy;
  const observed = formatTimeWib(emission?.timestamp, lang);

  return (
    <Panel
      title={t("live.veh.title")}
      description={t("live.veh.note")}
      aside={observed && `${observed} WIB`}
      aria-busy={!emission && !unavailable}
    >
      {!emission && unavailable ? (
        <StateNotice
          title={t("live.veh.emptyTitle")}
          description={t("live.veh.emptyMeta")}
        />
      ) : (
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border @2xl:grid-cols-4 @5xl:grid-cols-2">
          {VEHICLES.map(({ key, labelKey, Icon }) => {
            const raw = finiteNumber(counts?.[key]);
            return (
              <div key={key} className="bg-background p-4">
                <dt className="flex items-center gap-2 text-caption text-muted-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                  {t(labelKey)}
                </dt>
                <dd className="mt-2 font-heading text-3xl font-medium tabular-nums">
                  {!emission ? (
                    <Skeleton className="inline-block h-[0.7em] w-10" />
                  ) : raw == null ? (
                    EMPTY_VALUE
                  ) : isInstant ? (
                    String(Math.round(raw))
                  ) : (
                    formatLocalizedNumber(raw, lang, 1)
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
