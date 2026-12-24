"use client";

import { useMemo, useState, type ReactNode } from "react";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import { Panel } from "@/components/ui/panel";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber } from "@/i18n/format";
import type { EmissionTrendPoint } from "@/types";
import EmisiTrendChart from "./EmisiTrendChart";
import {
  buildTrendChartModel,
  DEFAULT_TREND_SERIES,
  TREND_SERIES_ITEMS,
} from "./emisiTrendModel";

export default function EmisiTrendPanel({
  trendData,
  loading,
  resolving,
  failed,
  rangeFrom,
  rangeTo,
  windowLabel,
  retryButton,
}: {
  trendData: EmissionTrendPoint[];
  loading: boolean;
  resolving: boolean;
  failed: boolean;
  rangeFrom: string | null;
  rangeTo: string | null;
  windowLabel: string;
  retryButton: ReactNode;
}) {
  const { t, lang } = useLanguage();
  const [selected, setSelected] = useState(DEFAULT_TREND_SERIES);
  const model = useMemo(
    () => buildTrendChartModel(trendData, selected),
    [trendData, selected],
  );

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
  } else if (!resolving && !trendData.length) {
    body = (
      <StateNotice
        title={t("emisi.trend.emptyTitle")}
        description={t("emisi.trend.emptyMeta")}
      />
    );
  } else if (!resolving && !model.series.length) {
    body = (
      <p className="grid h-80 place-items-center bg-surface text-muted-foreground">
        {t("emisi.trend.none")}
      </p>
    );
  } else {
    body = (
      <EmisiTrendChart
        trendData={trendData}
        model={model}
        resolving={resolving}
        rangeFrom={rangeFrom}
        rangeTo={rangeTo}
      />
    );
  }

  return (
    <Panel
      title={t("emisi.trend.title")}
      description={t("emisi.trend.meta")}
      aside={
        model.useLog ? `${windowLabel}, ${t("emisi.trend.log")}` : windowLabel
      }
      aria-busy={loading}
    >
      <SeriesToggles
        items={TREND_SERIES_ITEMS}
        active={selected}
        onChange={setSelected}
        label={t("emisi.series.aria")}
      />
      {body}
      {model.estimatedTotal > 0 ? (
        <p className="text-caption text-muted-foreground tabular-nums">
          {t("emisi.trend.estimated", {
            n: formatLocalizedNumber(model.estimatedTotal, lang, 0),
          })}
        </p>
      ) : null}
    </Panel>
  );
}
