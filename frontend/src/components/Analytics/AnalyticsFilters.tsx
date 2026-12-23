"use client";

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import type { EmissionAnalyticsFilter } from "@/types";
import RangePicker from "./RangePicker";

const RANGES: EmissionAnalyticsFilter["timeRange"][] = [
  "newest",
  "1h",
  "3h",
  "12h",
  "24h",
];

export default function AnalyticsFilters() {
  const { filter, setFilter, refresh } = useEmissionAnalytics();
  const { t } = useLanguage();
  const custom =
    filter.from && filter.to ? { from: filter.from, to: filter.to } : null;

  return (
    <>
      <SegmentedControl
        aria-label={t("range.label")}
        value={custom ? null : filter.timeRange}
        onValueChange={(timeRange) => {
          if (timeRange) setFilter({ timeRange, from: null, to: null });
        }}
      >
        {RANGES.map((range) => (
          <SegmentedControlItem
            key={range}
            value={range}
            className="max-@md:px-2"
          >
            {t(`range.${range}`)}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <RangePicker value={custom} onApply={setFilter} />
      <Button variant="ghost" className="ml-auto" onClick={refresh}>
        <RefreshCw aria-hidden="true" />
        {t("action.refresh")}
      </Button>
    </>
  );
}
