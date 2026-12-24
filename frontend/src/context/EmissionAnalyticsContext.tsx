"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AnalyticsQuery, EmissionAnalyticsFilter } from "@/types";
import { expireAnalyticsHttpCache } from "@/services/api";
import { analyticsAnchor, analyticsQuery } from "@/utils/emissionAnalytics";
import {
  useEmissionsConnection,
  useSegmentEmissionMap,
} from "./EmissionsContext";

interface AnalyticsContextValue {
  filter: EmissionAnalyticsFilter;
  query: AnalyticsQuery;
  setFilter: (patch: Partial<EmissionAnalyticsFilter>) => void;
  refresh: () => void;
}
const AnalyticsContext = createContext<AnalyticsContextValue | null>(null);

export function EmissionAnalyticsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const segmentEmissionMap = useSegmentEmissionMap();
  const { connectionStatus } = useEmissionsConnection();
  const [filter, setFilter] = useState<EmissionAnalyticsFilter>({
    timeRange: "newest",
    from: null,
    to: null,
  });
  const [anchor, setAnchor] = useState(() => analyticsAnchor(Date.now()));
  const lastFactRef = useRef("");

  const invalidateAnalytics = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["emission-trend-and-composition"],
    });
    void queryClient.invalidateQueries({ queryKey: ["vehicle-analytics"] });
  }, [queryClient]);

  const refresh = useCallback(() => {
    expireAnalyticsHttpCache();
    setAnchor(analyticsAnchor(Date.now()));
    invalidateAnalytics();
  }, [invalidateAnalytics]);

  const updateFilter = useCallback(
    (patch: Partial<EmissionAnalyticsFilter>) => {
      setFilter((previous) => ({ ...previous, ...patch }));
      setAnchor(analyticsAnchor(Date.now()));
    },
    [],
  );

  const following = !filter.from && !filter.to;

  // Safely derive the latest valid processed_at timestamp across live segments.
  const latestFact = useMemo(() => {
    let latestMs = 0;
    for (const segment of segmentEmissionMap.values()) {
      const parsed = Date.parse(segment.processed_at);
      if (Number.isFinite(parsed) && parsed > latestMs) {
        latestMs = parsed;
      }
    }
    return latestMs > 0 ? new Date(latestMs).toISOString() : "";
  }, [segmentEmissionMap]);

  const latestMinute = useMemo(() => {
    if (!latestFact) {
      return "";
    }
    const parsed = Date.parse(latestFact);
    return Number.isFinite(parsed) ? analyticsAnchor(parsed) : "";
  }, [latestFact]);

  // When a new minute arrives, the queryKey updates automatically below.
  // Only invalidate explicitly when a new fact arrives inside the same minute.
  useEffect(() => {
    if (!following || !latestFact || latestFact === lastFactRef.current) {
      return;
    }
    const previousFact = lastFactRef.current;
    lastFactRef.current = latestFact;
    if (!previousFact) {
      return;
    }
    const prevMinute = analyticsAnchor(Date.parse(previousFact));
    if (latestMinute === prevMinute) {
      invalidateAnalytics();
    }
  }, [following, latestFact, latestMinute, invalidateAnalytics]);

  // Without the socket nothing announces new facts, so poll until it is back.
  const polling = following && connectionStatus !== "connected";
  useEffect(() => {
    if (!polling) {
      return;
    }
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const now = latestMinute && latestMinute > anchor ? latestMinute : anchor;
  const query = useMemo(() => analyticsQuery(filter, now), [filter, now]);
  const value = useMemo(
    () => ({ filter, query, setFilter: updateFilter, refresh }),
    [filter, query, updateFilter, refresh],
  );
  return (
    <AnalyticsContext.Provider value={value}>
      {children}
    </AnalyticsContext.Provider>
  );
}

export function useEmissionAnalytics() {
  const context = useContext(AnalyticsContext);
  if (!context) {
    throw new Error("EmissionAnalyticsProvider is required");
  }
  return context;
}
