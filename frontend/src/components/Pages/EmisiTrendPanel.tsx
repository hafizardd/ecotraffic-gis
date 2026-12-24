"use client";

import { useMemo, useState, type ReactNode } from "react";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import { Panel } from "@/components/ui/panel";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import StateNotice from "@/components/ui/state-notice";
import { useLanguage } from "@/context/LanguageContext";
import type { EmissionTrendPoint, PollutantKey } from "@/types";
import EmisiTrendChart from "./EmisiTrendChart";
import {
  buildTrendChartModel,
  buildTrendMeasures,
  TREND_PRESET_NAMES,
  TREND_PRESETS,
  TREND_SERIES_ITEMS,
} from "./emisiTrendModel";

export default function EmisiTrendPanel({
  trendData,
  bucket,
  hasData,
  loading,
  resolving,
  failed,
  rangeFrom,
  rangeTo,
  windowLabel,
  retryButton,
}: {
  trendData: EmissionTrendPoint[];
  bucket: string | undefined;
  hasData: boolean;
  loading: boolean;
  resolving: boolean;
  failed: boolean;
  rangeFrom: string | null;
  rangeTo: string | null;
  windowLabel: string;
  retryButton: ReactNode;
}) {
  const { t, lang } = useLanguage();
  const [selected, setSelected] = useState<PollutantKey[]>([
    ...TREND_PRESETS.main,
  ]);
  const model = useMemo(
    () => buildTrendChartModel(trendData, selected),
    [trendData, selected],
  );
  const measures = buildTrendMeasures({
    bucket,
    hasData,
    points: trendData.length,
    samples: model.sampleTotal,
    estimated: model.estimatedTotal,
    lang,
    t,
  });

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
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          aria-label={t("emisi.trend.presets.aria")}
          value={model.preset}
          onValueChange={(name) => {
            if (name) {
              setSelected(TREND_PRESETS[name]);
            }
          }}
        >
          {TREND_PRESET_NAMES.map((name) => (
            <SegmentedControlItem key={name} value={name}>
              {t(`emisi.preset.${name}`)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <SeriesToggles
          items={TREND_SERIES_ITEMS}
          active={selected}
          onChange={setSelected}
          label={t("emisi.series.aria")}
        />
      </div>
      {body}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-caption">
        {measures.map((item) => (
          <div key={item.label} className="flex items-center gap-2">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="font-medium tabular-nums">
              {resolving ? <Skeleton className="h-3 w-8" /> : item.value}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
