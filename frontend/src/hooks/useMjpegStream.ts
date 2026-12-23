"use client";

import { useEffect, useState, type RefObject } from "react";
import { API_BASE } from "@/services/api";
import { readMjpeg } from "@/services/mjpeg";
import { reportTelemetry } from "@/services/telemetry";

export type StreamStatus = "loading" | "streaming" | "delayed" | "error";

export function useMjpegStream({
  cameraId,
  canvasRef,
  paused,
  unavailable,
}: {
  cameraId: string | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  paused: boolean;
  unavailable: boolean;
}) {
  const [status, setStatus] = useState<StreamStatus>("loading");
  const [gap, setGap] = useState(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [frameAt, setFrameAt] = useState<number | null>(null);

  // Reset the retained image only when the camera changes; pausing keeps it.
  useEffect(() => {
    if (!cameraId) {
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
      setStatus("loading");
    });
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    return () => {
      disposed = true;
    };
  }, [cameraId, canvasRef]);

  useEffect(() => {
    if (!cameraId || paused || unavailable) {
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
      setStatus(received ? "delayed" : "loading");
      try {
        if (!API_BASE) {
          throw new Error("API unavailable");
        }
        const response = await fetch(
          `${API_BASE}/api/cameras/${encodeURIComponent(cameraId)}/tracked.mjpg`,
          { signal: attempt.signal, cache: "no-store" },
        );
        if (!response.ok || !response.body) {
          throw new Error("Stream unavailable");
        }
        await readMjpeg(response.body, async (jpeg, metadata) => {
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
            lastId = metadata.id;
            received = true;
            lastFrame = performance.now() - metadata.ageMs;
            if (metadata.ageMs < 3000) {
              backoff = 1000;
            }
            setGap(Math.floor(metadata.ageMs / 1000));
            setFrameAt(Date.now() - metadata.ageMs);
            setHasFrame(true);
            setStatus(metadata.ageMs >= 3000 ? "delayed" : "streaming");
          } finally {
            bitmap.close();
          }
        });
      } catch {
        if (disposed || attempt.signal.aborted) {
          return;
        }
        failed = true;
        setStatus("error");
        reportTelemetry(
          "video_error",
          "video",
          "error",
          performance.now() - waitingSince,
        );
        retry = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    };

    const timer = setInterval(() => {
      if (document.hidden) {
        return;
      }
      const elapsed = performance.now() - lastFrame;
      setGap(Math.floor(elapsed / 1000));
      if (!failed && elapsed >= 3000) {
        setStatus("delayed");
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
        setStatus("error");
        retry = setTimeout(connect, backoff);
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
  }, [cameraId, canvasRef, paused, unavailable]);

  return {
    effectiveStatus: (unavailable ? "error" : status) as StreamStatus,
    gap,
    hasFrame,
    frameAt,
  };
}
