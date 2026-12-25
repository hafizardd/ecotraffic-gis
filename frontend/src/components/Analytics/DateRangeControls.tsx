"use client";

import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { useLanguage } from "@/context/LanguageContext";
import type { EmissionAnalyticsFilter } from "@/types";
import { ANALYTICS_RANGES } from "@/utils/emissionAnalytics";
import RangePicker from "./RangePicker";

export default function DateRangeControls({
  filter,
  onChange,
}: {
  filter: EmissionAnalyticsFilter;
  onChange: (patch: Partial<EmissionAnalyticsFilter>) => void;
}) {
  const { t } = useLanguage();
  const custom =
    filter.from && filter.to ? { from: filter.from, to: filter.to } : null;

  return (
    <>
      <SegmentedControl
        aria-label={t("range.label")}
        value={custom ? null : filter.timeRange}
        onValueChange={(timeRange) => {
          if (timeRange) {
            onChange({ timeRange, from: null, to: null });
          }
        }}
      >
        {ANALYTICS_RANGES.map((range) => (
          <SegmentedControlItem key={range} value={range}>
            {t(`range.${range}`)}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <RangePicker value={custom} onApply={onChange} />
    </>
  );
}
