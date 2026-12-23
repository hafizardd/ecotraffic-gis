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
import { analyticsQuery } from "@/utils/emissionAnalytics";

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
  const [filter, setFilter] = useState<EmissionAnalyticsFilter>({
    timeRange: "newest",
    from: null,
    to: null,
  });
  const [anchor, setAnchor] = useState(() => new Date().toISOString());
  const refresh = useCallback(() => {
    setAnchor(new Date().toISOString());
    void queryClient.invalidateQueries({
      queryKey: ["emission-trend-and-composition"],
    });
    void queryClient.invalidateQueries({ queryKey: ["vehicle-analytics"] });
    void queryClient.invalidateQueries({
      queryKey: ["latest-segment-emissions"],
    });
  }, [queryClient]);
  const updateFilter = useCallback(
    (patch: Partial<EmissionAnalyticsFilter>) => {
      setFilter((previous) => ({ ...previous, ...patch }));
      setAnchor(new Date().toISOString());
    },
    [],
  );
  useEffect(() => {
    if (filter.from || filter.to) {
      return;
    }
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [filter.from, filter.to, refresh]);
  const query = useMemo(() => analyticsQuery(filter, anchor), [filter, anchor]);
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
