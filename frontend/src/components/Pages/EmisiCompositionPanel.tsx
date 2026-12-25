"use client";

import type { CSSProperties, ReactNode } from "react";
import { Swatch } from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { CO2EQ_DEFINITION, ORDERED_POLLUTANTS } from "@/constants/emissions";
import { useLanguage } from "@/context/LanguageContext";
import { formatKg, formatSharePercent } from "@/i18n/format";
import type { EmissionKey } from "@/types";

export default function EmisiCompositionPanel({
  compositionByKey,
  totalMass,
  loading,
  resolving,
  failed,
  retryButton,
}: {
  compositionByKey: Map<EmissionKey, number | null>;
  totalMass: number;
  loading: boolean;
  resolving: boolean;
  failed: boolean;
  retryButton: ReactNode;
}) {
  const { t, lang } = useLanguage();
  const hasComposition = totalMass > 0;
  const co2eqValue = compositionByKey.get(CO2EQ_DEFINITION.key) ?? null;

  let body: ReactNode;
  if (failed) {
    body = (
      <StateNotice
        error
        title={t("emisi.comp.errorTitle")}
        description={t("emisi.errorMeta")}
        action={retryButton}
      />
    );
  } else if (!resolving && !hasComposition) {
    body = (
      <StateNotice
        title={t("emisi.comp.emptyTitle")}
        description={t("emisi.comp.emptyMeta")}
      />
    );
  } else {
    body = (
      <>
        <div
          className="flex h-6 gap-0.5 overflow-hidden rounded-sm bg-muted"
          role="img"
          aria-label={t("emisi.comp.barAria")}
        >
          {ORDERED_POLLUTANTS.map(({ key }) => {
            const value = compositionByKey.get(key);
            if (value == null || value <= 0) {
              return null;
            }
            return (
              <span
                key={key}
                className="data-bar"
                style={
                  {
                    "--bar-w": `${(value / totalMass) * 100}%`,
                    "--swatch": `var(--c-${key})`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
        <dl className="grid gap-x-8 tabular-nums @xl:grid-cols-2">
          {ORDERED_POLLUTANTS.map(({ key, label }) => {
            const value = compositionByKey.get(key) ?? null;
            return (
              <div
                key={key}
                className="flex h-10 items-center gap-2.5 border-b"
              >
                <Swatch color={`var(--c-${key})`} />
                <dt className="flex-1">{label}</dt>
                {resolving ? (
                  <Skeleton className="h-3 w-24" />
                ) : (
                  <>
                    <dd className="font-medium">{formatKg(value, lang)}</dd>
                    <dd className="w-16 text-right text-muted-foreground">
                      {formatSharePercent(
                        value == null ? null : value / totalMass,
                        lang,
                      )}
                    </dd>
                  </>
                )}
              </div>
            );
          })}
        </dl>
        <dl className="tabular-nums">
          <div className="flex h-10 items-center gap-2.5 border-b">
            <Swatch color="var(--c-co2eq)" />
            <dt className="flex-1 font-medium">{CO2EQ_DEFINITION.label}</dt>
            {resolving ? (
              <Skeleton className="h-3 w-36" />
            ) : (
              <>
                <dd className="font-medium">{formatKg(co2eqValue, lang)}</dd>
                <dd className="text-right text-caption text-muted-foreground">
                  {t("emisi.comp.co2eqNote")}
                </dd>
              </>
            )}
          </div>
        </dl>
      </>
    );
  }

  return (
    <Panel
      title={t("emisi.comp.title")}
      aside={t("unit.kgH")}
      aria-busy={loading}
      divider="4xl"
    >
      {body}
    </Panel>
  );
}
