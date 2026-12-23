"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchCameraEmissions } from "@/services/api";
import type { EmissionUpdate } from "@/types";

export interface Co2Point {
  timestamp: string;
  co2: number;
}

const WINDOW_MS = 30 * 60 * 1000;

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
  const [rows, setRows] = useState<Co2Point[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!cameraId) {
      return;
    }
    let active = true;
    const stateTimer = window.setTimeout(() => {
      if (active) {
        setLoading(true);
        setError(false);
      }
    }, 0);
    fetchCameraEmissions(cameraId, 50)
      .then((res) => {
        if (!active) {
          return;
        }
        const points = res.emissions
          .map((row) => toPoint(row.timestamp, row.total_co2_g_per_min))
          .filter((point): point is Co2Point => point !== null)
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        setRows(points);
        setError(false);
      })
      .catch(() => {
        if (active) {
          setError(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
      window.clearTimeout(stateTimer);
    };
  }, [cameraId, reloadToken]);

  useEffect(() => {
    if (!liveEmission) {
      return;
    }
    const point = toPoint(
      liveEmission.timestamp,
      liveEmission.total_co2_g_per_min,
    );
    if (!point) {
      return;
    }
    const timer = window.setTimeout(
      () =>
        setRows((previous) =>
          [
            ...previous.filter((item) => minuteOf(item) !== minuteOf(point)),
            point,
          ]
            .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
            .slice(-50),
        ),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [liveEmission]);

  const visibleData = useMemo(() => {
    if (!rows.length) {
      return [];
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
    loading,
    error,
    reload: () => setReloadToken((value) => value + 1),
  };
}
