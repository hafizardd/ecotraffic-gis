"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { watchHlsRecovery } from "@/services/hlsRecovery";
import {
  hlsRetryDelayMs,
  nextFallbackCount,
  type HlsFallbackReason,
} from "@/utils/liveRecovery";

/** Moves one camera to MJPEG when HLS fails, and back once HLS is healthy. */
export function useHlsFallback({
  cameraId,
  paused,
  unavailable,
}: {
  cameraId: string | null;
  paused: boolean;
  unavailable: boolean;
}) {
  const [fallback, setFallback] = useState<{
    cameraId: string;
    /** Null when this browser cannot play HLS, so there is nothing to retry. */
    retryDelayMs: number | null;
  } | null>(null);
  const historyRef = useRef({
    cameraId: "",
    count: 0,
    hlsSince: 0,
  });

  const fallBack = useCallback(
    (reason: HlsFallbackReason) => {
      if (!cameraId) {
        return;
      }
      const history = historyRef.current;
      const count =
        history.cameraId === cameraId
          ? nextFallbackCount(
              history.count,
              performance.now() - history.hlsSince,
            )
          : 1;
      historyRef.current = { cameraId, count, hlsSince: 0 };
      setFallback({
        cameraId,
        retryDelayMs: reason === "unsupported" ? null : hlsRetryDelayMs(count),
      });
    },
    [cameraId],
  );

  const active = fallback !== null && fallback.cameraId === cameraId;
  // Paused viewers keep the image they stopped on.
  const watching = active && !paused && !unavailable;
  const retryDelayMs = fallback?.retryDelayMs ?? null;

  useEffect(() => {
    if (!watching || !cameraId || retryDelayMs === null) {
      return;
    }
    return watchHlsRecovery({
      cameraId,
      delayMs: retryDelayMs,
      onHealthy: () => {
        historyRef.current.hlsSince = performance.now();
        setFallback(null);
      },
    });
  }, [watching, cameraId, retryDelayMs]);

  return { fallbackActive: active, fallBack };
}
