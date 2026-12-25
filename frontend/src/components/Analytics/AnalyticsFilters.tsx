"use client";

import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import DateRangeControls from "./DateRangeControls";

export default function AnalyticsFilters() {
  const { filter, setFilter } = useEmissionAnalytics();
  return <DateRangeControls filter={filter} onChange={setFilter} />;
}
