"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchCameraEmissions } from "@/services/api";
import type { EmissionUpdate } from "@/types";

export interface Co2Point {
  timestamp: string;
  co2: number;
}

const WINDOW_MS = 30 * 60 * 1000;
const EMPTY_POINTS: Co2Point[] = [];

function toPoint(timestamp: string, co2: unknown): Co2Point | null {
  const value = Number(co2);
  if (!Number.isFinite(value)) {
    return null;
  }
  return { timestamp, co2: value };
}

// Live messages arrive about once a second. One point per minute keeps the
// whole window on screen instead of its last few seconds.
function minuteOf(point: Co2Point): number {
  return Math.floor(Date.parse(point.timestamp) / 60000);
}

export function useRollingCo2Series(
  cameraId: string | null,
  liveEmission: EmissionUpdate | null,
) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ["camera-emissions", cameraId] as const,
    [cameraId],
  );

  const { data, isPending, isError, refetch } = useQuery({
    queryKey,
    enabled: Boolean(cameraId),
    queryFn: async ({ signal }) => {
      const res = await fetchCameraEmissions(cameraId as string, 50, signal);
      return res.emissions
        .map((row) => toPoint(row.timestamp, row.total_co2_g_per_min))
        .filter((point): point is Co2Point => point !== null)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    },
  });

  useEffect(() => {
    if (!cameraId || !liveEmission) {
      return;
    }
    const point = toPoint(
      liveEmission.timestamp,
      liveEmission.total_co2_g_per_min,
    );
    if (!point) {
      return;
    }
    queryClient.setQueryData<Co2Point[]>(queryKey, (previous = []) =>
      [...previous.filter((item) => minuteOf(item) !== minuteOf(point)), point]
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
        .slice(-50),
    );
  }, [cameraId, liveEmission, queryClient, queryKey]);

  const rows = data ?? EMPTY_POINTS;

  const visibleData = useMemo(() => {
    if (!rows.length) {
      return EMPTY_POINTS;
    }
    const latest = Math.max(
      ...rows
        .map((point) => Date.parse(point.timestamp))
        .filter(Number.isFinite),
    );
    if (!Number.isFinite(latest)) {
      return rows;
    }
    return rows.filter((point) => {
      const time = Date.parse(point.timestamp);
      return (
        Number.isFinite(time) && time >= latest - WINDOW_MS && time <= latest
      );
    });
  }, [rows]);

  return {
    rows,
    visibleData,
    loading: Boolean(cameraId) && isPending,
    error: isError,
    reload: () => {
      void refetch();
    },
  };
}
