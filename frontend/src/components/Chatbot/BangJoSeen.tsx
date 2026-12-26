"use client";

import { useLanguage } from "@/context/LanguageContext";
import { EMPTY_VALUE, formatTimeWib } from "@/i18n/format";
import type { VehiclesInView } from "@/types";
import BangJoStreet, { useVehiclesInView } from "./BangJoStreet";

function Reading({
  label,
  vehicles,
}: {
  label: string;
  vehicles: VehiclesInView | undefined;
}) {
  const { t, lang } = useLanguage();
  return (
    <div className="flex min-w-0 flex-col gap-2 bg-background p-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex flex-col gap-2 tabular-nums">
        {vehicles ? (
          <>
            <BangJoStreet vehicles={vehicles} motion="none" />
            {t("chat.seenCount", {
              n: vehicles.total,
              time: formatTimeWib(vehicles.timestamp, lang) ?? EMPTY_VALUE,
            })}
          </>
        ) : (
          EMPTY_VALUE
        )}
      </dd>
    </div>
  );
}

/** Traffic moves on after an answer, so it shows its moment beside the present. */
export default function BangJoSeen({ then }: { then: VehiclesInView }) {
  const { t } = useLanguage();
  const now = useVehiclesInView();
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border text-caption">
      <Reading label={t("chat.seenThen")} vehicles={then} />
      <Reading label={t("chat.seenNow")} vehicles={now} />
    </dl>
  );
}
