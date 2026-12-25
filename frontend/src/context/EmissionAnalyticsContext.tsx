"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AnalyticsQuery, EmissionAnalyticsFilter } from "@/types";
import { expireAnalyticsHttpCache } from "@/services/api";
import { useSegmentEmissions } from "@/hooks/useLiveEmissions";
import { useUrlAnalyticsFilter } from "@/hooks/useUrlAnalyticsFilter";
import { analyticsAnchor, analyticsQuery } from "@/utils/emissionAnalytics";
import { useEmissionsConnection } from "./EmissionsContext";

interface AnalyticsContextValue {
  filter: EmissionAnalyticsFilter;
  /** Call when fetching, so a rolling range ends at the current minute. */
  resolveQuery: () => AnalyticsQuery;
  setFilter: (patch: Partial<EmissionAnalyticsFilter>) => void;
}

const AnalyticsContext = createContext<AnalyticsContextValue | null>(null);

export function EmissionAnalyticsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const segmentEmissions = useSegmentEmissions();
  const { connectionStatus } = useEmissionsConnection();
  const { filter, setFilter } = useUrlAnalyticsFilter();

  const invalidateAnalytics = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["emission-trend-and-composition"],
    });
    void queryClient.invalidateQueries({ queryKey: ["vehicle-analytics"] });
  }, [queryClient]);

  const refresh = useCallback(() => {
    expireAnalyticsHttpCache();
    invalidateAnalytics();
  }, [invalidateAnalytics]);

  const following = !filter.from && !filter.to;

  // Latest valid processed_at across live segments, 0 when there is none.
  const latestFactMs = useMemo(
    () =>
      Math.max(
        0,
        ...Object.values(segmentEmissions)
          .map((segment) => Date.parse(segment.processed_at))
          .filter(Number.isFinite),
      ),
    [segmentEmissions],
  );
  const lastFactRef = useRef(latestFactMs);

  // The query keys hold the selected range, not its times, so a new fact has to
  // ask for the refetch.
  useEffect(() => {
    if (latestFactMs === lastFactRef.current) {
      return;
    }
    lastFactRef.current = latestFactMs;
    if (following) {
      invalidateAnalytics();
    }
  }, [following, latestFactMs, invalidateAnalytics]);

  // Without the socket nothing announces new facts, so poll until it is back.
  const polling = following && connectionStatus !== "connected";
  useEffect(() => {
    if (!polling) {
      return;
    }
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  // A fact newer than this device's clock still belongs in the range.
  const resolveQuery = useCallback(
    () =>
      analyticsQuery(
        filter,
        analyticsAnchor(Math.max(Date.now(), latestFactMs)),
      ),
    [filter, latestFactMs],
  );
  const value = useMemo(
    () => ({ filter, resolveQuery, setFilter }),
    [filter, resolveQuery, setFilter],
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
