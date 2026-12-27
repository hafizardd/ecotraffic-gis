"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  createHlsLiveController,
  type HlsLiveController,
} from "@/services/hlsPlayer";
import type { VehicleKey } from "@/types";
import type { LiveFrameReading } from "@/utils/liveOverlay";
import type { HlsFallbackReason } from "@/utils/liveRecovery";
import type { StreamStatus } from "@/utils/streamStatus";

export function useHlsLiveStream({
  cameraId,
  videoRef,
  overlayCanvasRef,
  enabled,
  paused,
  unavailable,
  showBoxes,
  showRoi,
  labels,
  onFrameReading,
  onFallbackToMjpeg,
}: {
  cameraId: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  overlayCanvasRef: RefObject<HTMLCanvasElement | null>;
  enabled: boolean;
  paused: boolean;
  unavailable: boolean;
  showBoxes: boolean;
  showRoi: boolean;
  labels: Record<VehicleKey, string>;
  onFrameReading?: (reading: LiveFrameReading | null) => void;
  onFallbackToMjpeg?: (reason: HlsFallbackReason) => void;
}) {
  const [status, setStatus] = useState<StreamStatus>("loading");
  const [gap, setGap] = useState(0);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [frameAt, setFrameAt] = useState<number | null>(null);

  const controllerRef = useRef<HlsLiveController | null>(null);
  const pausedRef = useRef(paused);
  const renderPrefsRef = useRef({ showBoxes, showRoi, labels });

  const emitFrameReading = useEffectEvent(
    (reading: LiveFrameReading | null) => {
      onFrameReading?.(reading);
    },
  );
  const emitFallbackToMjpeg = useEffectEvent((reason: HlsFallbackReason) => {
    onFallbackToMjpeg?.(reason);
  });

  useEffect(() => {
    const nextPrefs = { showBoxes, showRoi, labels };
    renderPrefsRef.current = nextPrefs;
    controllerRef.current?.setRenderPrefs(nextPrefs);
  }, [showBoxes, showRoi, labels]);

  useEffect(() => {
    pausedRef.current = paused;
    controllerRef.current?.setPaused(paused);
  }, [paused]);

  // Reset retained state only when switching camera or toggling HLS mode.
  useEffect(() => {
    if (!enabled) {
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
      emitFrameReading(null);
    });
    const canvas = overlayCanvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    return () => {
      disposed = true;
    };
  }, [cameraId, enabled, overlayCanvasRef]);

  useEffect(() => {
    if (!enabled || !cameraId || unavailable) {
      return;
    }
    const video = videoRef.current;
    const canvas = overlayCanvasRef.current;
    if (!video || !canvas) {
      return;
    }
    const controller = createHlsLiveController({
      cameraId,
      video,
      canvas,
      initialPaused: pausedRef.current,
      initialPrefs: renderPrefsRef.current,
      onStatus: setStatus,
      onGap: setGap,
      onDelaySeconds: setDelaySeconds,
      onHasFrame: setHasFrame,
      onFrameAt: setFrameAt,
      onFrameReading: emitFrameReading,
      onFallbackToMjpeg: emitFallbackToMjpeg,
    });
    controllerRef.current = controller;
    controller.start();
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [cameraId, enabled, unavailable, videoRef, overlayCanvasRef]);

  return {
    effectiveStatus: unavailable ? "error" : status,
    gap,
    delaySeconds,
    hasFrame,
    frameAt,
  };
}
