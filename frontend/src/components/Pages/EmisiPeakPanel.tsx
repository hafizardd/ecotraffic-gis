"use client";

import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChartPending } from "@/components/charts/theme";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import {
  EMPTY_VALUE,
  formatDateTimeWib,
  formatDateWib,
  formatKg,
  formatSignedPercent,
  formatTimeWib,
  formatWindowRangeWib,
} from "@/i18n/format";
import type { PeakSummary } from "@/utils/emissionAnalytics";

export default function EmisiPeakPanel({
  summary,
  loading,
  resolving,
  failed,
  retryButton,
}: {
  summary: PeakSummary | null;
  loading: boolean;
  resolving: boolean;
  failed: boolean;
  retryButton: ReactNode;
}) {
  const { t, lang } = useLanguage();
  const peakMax = summary
    ? Math.max(...summary.bars.map((bar) => bar.value), 0)
    : 0;

  const peakBarLabel = (timestamp: string): string => {
    if (!summary) {
      return EMPTY_VALUE;
    }
    const firstDate = formatDateWib(summary.bars[0].timestamp, lang, false);
    const lastDate = formatDateWib(summary.bars.at(-1)?.timestamp, lang, false);
    const time = formatTimeWib(timestamp, lang) ?? EMPTY_VALUE;
    return firstDate === lastDate
      ? time
      : `${formatDateWib(timestamp, lang, false)} ${time}`;
  };

  let body: ReactNode;
  if (failed) {
    body = (
      <StateNotice
        error
        title={t("emisi.trend.errorTitle")}
        description={t("emisi.errorMeta")}
        action={retryButton}
      />
    );
  } else if (!resolving && !summary) {
    body = (
      <StateNotice
        title={t("emisi.peak.emptyTitle")}
        description={t("emisi.peak.emptyMeta")}
      />
    );
  } else {
    const tickBars = summary
      ? [
          { id: "start", bar: summary.bars[0] },
          { id: "mid", bar: summary.bars[Math.floor(summary.bars.length / 2)] },
          { id: "end", bar: summary.bars[summary.bars.length - 1] },
        ]
      : [];

    body = (
      <>
        <div>
          <div className="font-heading text-title">
            {summary ? (
              <>
                {formatKg(summary.peakValue, lang)}
                <small className="ml-1.5 font-sans text-caption font-normal tracking-normal text-muted-foreground">
                  {t("unit.kgH")}
                </small>
              </>
            ) : (
              <Skeleton className="inline-block h-cap w-32" />
            )}
          </div>
          <div className="text-muted-foreground tabular-nums">
            {summary ? (
              <>
                {formatWindowRangeWib(
                  summary.windowStart,
                  summary.windowEnd,
                  lang,
                )}
                {summary.bars.length > 1 &&
                  summary.deltaPercent != null &&
                  `, ${t("emisi.peak.delta", {
                    v: formatSignedPercent(summary.deltaPercent, lang),
                  })}`}
              </>
            ) : (
              <Skeleton className="inline-block h-cap w-48" />
            )}
          </div>
        </div>
        {resolving ? (
          <div className="h-40">
            <ChartPending label={t("emisi.trend.loading")} />
          </div>
        ) : (
          summary &&
          summary.bars.length >= 2 && (
            <div>
              <div
                className="flex h-40 items-end gap-1 border-b border-border-strong"
                role="img"
                aria-label={t("emisi.peak.barsAria", {
                  t: formatDateTimeWib(summary.peakTimestamp, lang),
                })}
              >
                {summary.bars.map((bar) => (
                  <span
                    key={bar.timestamp}
                    className={cn(
                      "chart-frame flex-1 rounded-t-sm",
                      bar.isPeak ? "bg-(--c-co2eq)" : "bg-(--chart-neutral)",
                    )}
                    style={
                      {
                        "--chart-h": `${peakMax > 0 ? Math.max(2, (bar.value / peakMax) * 100) : 2}%`,
                      } as CSSProperties
                    }
                    title={`${formatDateTimeWib(bar.timestamp, lang)}, ${formatKg(bar.value, lang)} ${t("unit.kgH")}`}
                  />
                ))}
              </div>
              <div
                className="flex justify-between pt-2 text-xs text-muted-foreground tabular-nums"
                aria-hidden="true"
              >
                {tickBars.map(({ id, bar }) => (
                  <span key={id}>{peakBarLabel(bar.timestamp)}</span>
                ))}
              </div>
            </div>
          )
        )}
      </>
    );
  }

  return (
    <Panel title={t("emisi.peak.title")} aria-busy={loading}>
      {body}
    </Panel>
  );
}
