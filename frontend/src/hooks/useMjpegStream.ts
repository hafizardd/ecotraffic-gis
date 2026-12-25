"use client";

import { useEffect, useState, type RefObject } from "react";
import { openMjpegStream, readMjpeg } from "@/services/mjpeg";
import { reportTelemetry } from "@/services/telemetry";
import type { StreamStatus } from "@/utils/streamStatus";

export function useMjpegStream({
  cameraId,
  canvasRef,
  enabled = true,
  paused,
  unavailable,
}: {
  cameraId: string | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  enabled?: boolean;
  paused: boolean;
  unavailable: boolean;
}) {
  const [status, setStatus] = useState<StreamStatus>("loading");
  const [gap, setGap] = useState(0);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [frameAt, setFrameAt] = useState<number | null>(null);

  // Reset the retained image only when the camera changes; pausing keeps it.
  useEffect(() => {
    if (!cameraId || !enabled) {
      return;
    }
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) {
        return;
      }
      setHasFrame(false);
      setFrameAt(null);
      setGap(0);
      setDelaySeconds(0);
      setStatus("loading");
    });
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    return () => {
      disposed = true;
    };
  }, [cameraId, canvasRef, enabled]);

  useEffect(() => {
    if (!enabled || !cameraId || paused || unavailable) {
      return;
    }
    let disposed = false;
    let controller: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let backoff = 1000;
    let lastFrame = performance.now();
    let waitingSince = lastFrame;
    let received = false;
    let lastId: string | undefined;
    let attemptStarted = lastFrame;
    let failed = false;
    let timeoutReported = false;
    let lastUiUpdate = 0;
    let lastStatus: StreamStatus = "loading";
    let lastGap = 0;
    let lastDelay = 0;
    let lastHasFrame = false;

    const pushStatus = (next: StreamStatus) => {
      if (next !== lastStatus) {
        lastStatus = next;
        setStatus(next);
      }
    };
    const pushGap = (next: number) => {
      if (next !== lastGap) {
        lastGap = next;
        setGap(next);
      }
    };
    const pushDelay = (next: number) => {
      if (next !== lastDelay) {
        lastDelay = next;
        setDelaySeconds(next);
      }
    };

    const connect = async () => {
      if (disposed || document.hidden) {
        return;
      }
      const attempt = new AbortController();
      controller = attempt;
      waitingSince = performance.now();
      attemptStarted = waitingSince;
      timeoutReported = false;
      failed = false;
      pushStatus(received ? "delayed" : "loading");
      try {
        const body = await openMjpegStream(cameraId, attempt.signal);
        await readMjpeg(body, async (jpeg, metadata) => {
          if (metadata.id && metadata.id === lastId) {
            return;
          }
          const bitmap = await createImageBitmap(
            new Blob([jpeg], { type: "image/jpeg" }),
          );
          try {
            if (disposed || attempt.signal.aborted) {
              return;
            }
            const canvas = canvasRef.current;
            const context = canvas?.getContext("2d");
            if (!canvas || !context) {
              throw new Error("Video rendering unavailable");
            }
            if (canvas.width !== bitmap.width) {
              canvas.width = bitmap.width;
            }
            if (canvas.height !== bitmap.height) {
              canvas.height = bitmap.height;
            }
            context.drawImage(bitmap, 0, 0);
            if (!received) {
              reportTelemetry(
                "video_load_event",
                "video",
                "ok",
                performance.now() - waitingSince,
              );
            }
            const nowPerf = performance.now();
            const isFirstFrame = !received;
            lastId = metadata.id;
            received = true;
            // Track transport liveness separately from filming age so normal
            // HLS broadcast lag does not trip stall detection or reconnects.
            lastFrame = nowPerf;
            backoff = 1000;
            if (!lastHasFrame) {
              lastHasFrame = true;
              setHasFrame(true);
            }
            pushGap(0);
            pushStatus("streaming");
            if (isFirstFrame || nowPerf - lastUiUpdate >= 1000) {
              lastUiUpdate = nowPerf;
              pushDelay(Math.max(0, Math.round(metadata.ageMs / 1000)));
              setFrameAt(Date.now() - metadata.ageMs);
            }
          } finally {
            bitmap.close();
          }
        });
      } catch {
        if (disposed || attempt.signal.aborted) {
          return;
        }
        failed = true;
        pushStatus("error");
        reportTelemetry(
          "video_error",
          "video",
          "error",
          performance.now() - waitingSince,
        );
        retry = setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    };

    const timer = setInterval(() => {
      if (document.hidden) {
        return;
      }
      const elapsed = performance.now() - lastFrame;
      if (!failed && elapsed >= 3000) {
        pushGap(Math.floor(elapsed / 1000));
        pushStatus("delayed");
      }
      if (!timeoutReported && elapsed >= 15000) {
        reportTelemetry("video_loading_timeout", "video", "timeout", elapsed);
        timeoutReported = true;
      }
      if (
        !failed &&
        elapsed >= 30000 &&
        performance.now() - attemptStarted >= 30000
      ) {
        controller?.abort();
        failed = true;
        pushStatus("error");
        retry = setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    }, 1000);

    const visibility = () => {
      controller?.abort();
      clearTimeout(retry);
      if (!document.hidden) {
        void connect();
      }
    };
    document.addEventListener("visibilitychange", visibility);
    void connect();
    return () => {
      disposed = true;
      controller?.abort();
      clearTimeout(retry);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [cameraId, canvasRef, enabled, paused, unavailable]);

  return {
    effectiveStatus: unavailable ? "error" : status,
    gap,
    delaySeconds,
    hasFrame,
    frameAt,
  };
}
