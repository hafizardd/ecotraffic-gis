"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import type { EmissionAnalyticsFilter } from "@/types";
import { filterFromSearch, searchWithFilter } from "@/utils/emissionAnalytics";

const DEFAULT_FILTER = filterFromSearch("");
const noSubscription = () => () => {};

/**
 * Hydration-safe URL-synced date-range filter shared by analytics pages and Riwayat.
 */
export function useUrlAnalyticsFilter() {
  const pathname = usePathname();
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

  // Runs on navigation too: links between pages carry no filter.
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

  const setFilter = useCallback((patch: Partial<EmissionAnalyticsFilter>) => {
    setUrlFilter((previous) => ({ ...(previous ?? DEFAULT_FILTER), ...patch }));
  }, []);

  return { filter, setFilter };
}
