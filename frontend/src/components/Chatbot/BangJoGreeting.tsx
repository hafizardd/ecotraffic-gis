"use client";

import type { ReactNode } from "react";
import BrandLogo from "@/components/ui/BrandLogo";
import { useLanguage } from "@/context/LanguageContext";
import useNow from "@/hooks/useNow";
import { EMPTY_VALUE, formatTimeWib } from "@/i18n/format";
import { greetingKey } from "@/utils/bangjoConversations";
import BangJoStreet, { useVehiclesInView } from "./BangJoStreet";

export default function BangJoGreeting({ children }: { children: ReactNode }) {
  const { t, lang } = useLanguage();
  const now = useNow();
  const vehicles = useVehiclesInView();

  return (
    <div className="flex min-h-0 flex-1 basis-0 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto mt-auto flex w-full max-w-3xl flex-col items-center gap-8 px-4 pt-4 pb-8">
        <h2 className="flex items-center gap-3 font-serif text-title">
          <BrandLogo size={40} />
          {now === null ? t("chat.title") : t(greetingKey(now))}
        </h2>
        {vehicles ? (
          <div className="reveal-now flex w-full flex-col gap-2">
            <BangJoStreet vehicles={vehicles} motion="drive" />
            <p className="text-center text-caption text-muted-foreground tabular-nums">
              {t("chat.street", {
                n: vehicles.total,
                time: formatTimeWib(vehicles.timestamp, lang) ?? EMPTY_VALUE,
              })}
            </p>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}
