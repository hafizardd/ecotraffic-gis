"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AnalyticsQuery, EmissionAnalyticsFilter } from "@/types";
import { expireAnalyticsHttpCache } from "@/services/api";
import { analyticsAnchor, analyticsQuery } from "@/utils/emissionAnalytics";
import { useEmissionsContext } from "./EmissionsContext";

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
  const { segmentEmissionMap, connectionStatus } = useEmissionsContext();
  const [filter, setFilter] = useState<EmissionAnalyticsFilter>({
    timeRange: "newest",
    from: null,
    to: null,
  });
  const [anchor, setAnchor] = useState(() => analyticsAnchor(Date.now()));
  const refetch = useCallback(() => {
    expireAnalyticsHttpCache();
    void queryClient.invalidateQueries({
      queryKey: ["emission-trend-and-composition"],
    });
    void queryClient.invalidateQueries({ queryKey: ["vehicle-analytics"] });
    void queryClient.invalidateQueries({
      queryKey: ["latest-segment-emissions"],
    });
  }, [queryClient]);
  const refresh = useCallback(() => {
    setAnchor(analyticsAnchor(Date.now()));
    refetch();
  }, [refetch]);
  const updateFilter = useCallback(
    (patch: Partial<EmissionAnalyticsFilter>) => {
      setFilter((previous) => ({ ...previous, ...patch }));
      setAnchor(analyticsAnchor(Date.now()));
    },
    [],
  );
  const following = !filter.from && !filter.to;
  // The backend pushes a segment after storing its new fact, so that push is the
  // moment the charts are out of date. Repeated pushes of one fact change nothing.
  const latestFact = [...segmentEmissionMap.values()]
    .map((segment) => new Date(segment.processed_at).toISOString())
    .reduce((latest, time) => (time > latest ? time : latest), "");
  useEffect(() => {
    if (following && latestFact) {
      refetch();
    }
  }, [following, latestFact, refetch]);
  // Without the socket nothing announces new facts, so poll until it is back.
  const polling = following && connectionStatus !== "connected";
  useEffect(() => {
    if (!polling) {
      return;
    }
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [polling, refresh]);
  const latestMinute = latestFact && analyticsAnchor(Date.parse(latestFact));
  const now = latestMinute > anchor ? latestMinute : anchor;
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
