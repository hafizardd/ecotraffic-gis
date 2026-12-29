"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchCameraEmissions } from "@/services/api";
import useCameras from "@/hooks/useCameras";
import type { EmissionUpdate } from "@/types";
import {
  mergeRollingCo2eqPoint,
  resolveCo2eqPoint,
  ROLLING_MAX_POINTS,
  sliceRollingWindow,
  type Co2eqPoint,
} from "@/utils/rollingCo2eq";

const EMPTY_POINTS: Co2eqPoint[] = [];

export function useRollingCo2eqSeries(
  cameraId: string | null,
  liveEmission: EmissionUpdate | null,
) {
  const queryClient = useQueryClient();
  const { loading: camerasLoading } = useCameras();
  const queryKey = useMemo(
    () => ["camera-emissions", cameraId] as const,
    [cameraId],
  );

  const { data, isPending, isError, refetch } = useQuery({
    queryKey,
    enabled: Boolean(cameraId),
    queryFn: async ({ signal }) => {
      const res = await fetchCameraEmissions(
        cameraId as string,
        ROLLING_MAX_POINTS,
        signal,
      );
      return res.emissions
        .map((row) => resolveCo2eqPoint(row))
        .filter((point): point is Co2eqPoint => point !== null)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    },
  });

  useEffect(() => {
    if (!cameraId || !liveEmission) {
      return;
    }
    const point = resolveCo2eqPoint(liveEmission);
    if (!point) {
      return;
    }
    queryClient.setQueryData<Co2eqPoint[]>(queryKey, (previous = []) =>
      mergeRollingCo2eqPoint(previous, point),
    );
  }, [cameraId, liveEmission, queryClient, queryKey]);

  const rows = data ?? EMPTY_POINTS;

  const visibleData = useMemo(
    () => (rows.length ? sliceRollingWindow(rows) : EMPTY_POINTS),
    [rows],
  );

  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    rows,
    visibleData,
    loading: isPending && (Boolean(cameraId) || camerasLoading),
    error: isError,
    reload,
  };
}
