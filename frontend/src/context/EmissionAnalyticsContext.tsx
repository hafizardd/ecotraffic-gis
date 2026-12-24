"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import type { AnalyticsQuery, EmissionAnalyticsFilter } from "@/types";
import { expireAnalyticsHttpCache } from "@/services/api";
import { useSegmentEmissions } from "@/hooks/useLiveEmissions";
import {
  analyticsAnchor,
  analyticsQuery,
  filterFromSearch,
  searchWithFilter,
} from "@/utils/emissionAnalytics";
import { useEmissionsConnection } from "./EmissionsContext";

interface AnalyticsContextValue {
  filter: EmissionAnalyticsFilter;
  /** Call when fetching, so a rolling range ends at the current minute. */
  resolveQuery: () => AnalyticsQuery;
  setFilter: (patch: Partial<EmissionAnalyticsFilter>) => void;
  refresh: () => void;
}

const DEFAULT_FILTER = filterFromSearch("");
const noSubscription = () => () => {};

const AnalyticsContext = createContext<AnalyticsContextValue | null>(null);

export function EmissionAnalyticsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const segmentEmissions = useSegmentEmissions();
  const { connectionStatus } = useEmissionsConnection();
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  // The URL is only readable after hydration, so null means "not read yet".
  const [urlFilter, setUrlFilter] = useState<EmissionAnalyticsFilter | null>(
    null,
  );
  if (hydrated && urlFilter === null) {
    setUrlFilter(filterFromSearch(window.location.search));
  }
  const filter = urlFilter ?? DEFAULT_FILTER;

  // Runs on navigation too: links between analytics pages carry no filter.
  useEffect(() => {
    if (!urlFilter) {
      return;
    }
    const { search, hash } = window.location;
    const next = searchWithFilter(search, urlFilter);
    if (next !== search) {
      window.history.replaceState(null, "", `${pathname}${next}${hash}`);
    }
  }, [urlFilter, pathname]);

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

  const setFilter = useCallback((patch: Partial<EmissionAnalyticsFilter>) => {
    setUrlFilter((previous) => ({ ...(previous ?? DEFAULT_FILTER), ...patch }));
  }, []);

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
    () => ({ filter, resolveQuery, setFilter, refresh }),
    [filter, resolveQuery, setFilter, refresh],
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
