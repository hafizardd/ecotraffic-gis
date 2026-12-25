"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import type HlsType from "hls.js";
import {
  fetchLiveHlsBoxes,
  fetchLiveHlsPlaylist,
  probeLiveHlsOrigin,
} from "@/services/hls";
import { reportTelemetry } from "@/services/telemetry";
import type { VehicleKey } from "@/types";
import {
  drawOverlayFrame,
  extractPartIdFromUrl,
  interpolateBoxes,
  occupancyChanged,
  parseHlsPlaylistParts,
  resolvePartByEpoch,
  type LiveBoxesPart,
  type LiveFrameReading,
} from "@/utils/liveOverlay";
import type { StreamStatus } from "@/utils/streamStatus";

interface ActiveFragment {
  partId: string;
  fragStart: number;
  fragDuration: number;
  pdtMs: number | null;
}

const MAX_CACHED_PARTS = 40;
const STALL_FALLBACK_COUNT = 5;
const STALL_WINDOW_MS = 35_000;
const MAX_PROBE_503_RETRIES = 3;
const MAX_FATAL_RETRIES = 3;
const CATCHUP_LAG_SECONDS = 14;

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
  onFallbackToMjpeg?: () => void;
}) {
  const [status, setStatus] = useState<StreamStatus>("loading");
  const [gap, setGap] = useState(0);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [frameAt, setFrameAt] = useState<number | null>(null);

  const renderPrefsRef = useRef({ showBoxes, showRoi, labels });
  const pausedRef = useRef(paused);
  const redrawRef = useRef<(() => void) | null>(null);
  const hlsRef = useRef<HlsType | null>(null);

  const emitFrameReading = useEffectEvent(
    (reading: LiveFrameReading | null) => {
      onFrameReading?.(reading);
    },
  );
  const emitFallbackToMjpeg = useEffectEvent(() => {
    onFallbackToMjpeg?.();
  });

  useEffect(() => {
    renderPrefsRef.current = { showBoxes, showRoi, labels };
    redrawRef.current?.();
  }, [showBoxes, showRoi, labels]);

  // Handle pause / resume without tearing down the HLS session or decoder.
  useEffect(() => {
    const wasPaused = pausedRef.current;
    pausedRef.current = paused;
    const video = videoRef.current;
    if (!enabled || !video) {
      return;
    }
    if (paused) {
      video.pause();
      redrawRef.current?.();
      return;
    }
    if (wasPaused && !document.hidden) {
      seekToLiveEdge(video, hlsRef.current);
      void video.play().catch(() => {});
    }
  }, [enabled, paused, videoRef]);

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

    let disposed = false;
    const abortController = new AbortController();
    const partsById = new Map<string, LiveBoxesPart>();
    const partOrder: string[] = [];
    const inflightParts = new Set<string>();
    const stallTimestamps: number[] = [];
    const loadedFrags = new Map<string, ActiveFragment>();

    let hls: HlsType | null = null;
    let origin = "";
    let playlistUrl = "";
    let nativeMode = false;
    let activeFrag: ActiveFragment | null = null;
    let lastKnownRoi: [number, number][] | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let nativePollTimer: ReturnType<typeof setInterval> | undefined;
    let rafHandle: number | null = null;
    let vfcHandle: number | null = null;

    let startedAt = performance.now();
    let lastProgressAt = startedAt;
    let lastVideoTime = -1;
    let lastUiUpdate = 0;
    let lastReadingPush = 0;
    let lastOccupancy: Record<VehicleKey, number> | null = null;
    let lastFilmedAtMs: number | null = null;
    let probe503Count = 0;
    let fatalErrorCount = 0;
    let backoff = 1500;
    let receivedFirstFrame = false;
    let timeoutReported = false;

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW) {
        canvas.width = targetW;
      }
      if (canvas.height !== targetH) {
        canvas.height = targetH;
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            syncCanvasSize();
            renderCurrentFrame();
          })
        : null;
    resizeObserver?.observe(canvas);
    syncCanvasSize();

    const storePart = (part: LiveBoxesPart) => {
      if (part.roi && part.roi.length >= 3) {
        lastKnownRoi = part.roi;
      }
      if (!partsById.has(part.part_id)) {
        partOrder.push(part.part_id);
      }
      partsById.set(part.part_id, part);
      while (partOrder.length > MAX_CACHED_PARTS) {
        const oldest = partOrder.shift();
        if (oldest) {
          partsById.delete(oldest);
        }
      }
    };

    const prefetchBoxes = (partId: string) => {
      if (disposed || partsById.has(partId) || inflightParts.has(partId)) {
        return;
      }
      inflightParts.add(partId);
      void fetchLiveHlsBoxes(origin, cameraId, partId, abortController.signal)
        .then((part) => {
          if (disposed || !part) {
            return;
          }
          storePart(part);
          if (pausedRef.current) {
            renderCurrentFrame();
          }
        })
        .catch(() => {})
        .finally(() => {
          inflightParts.delete(partId);
        });
    };

    const findNeighborParts = (current: LiveBoxesPart) => {
      let prev: LiveBoxesPart | null = null;
      let next: LiveBoxesPart | null = null;
      for (const candidate of partsById.values()) {
        if (candidate.seq === current.seq - 1 && !current.discontinuity) {
          prev = candidate;
        } else if (
          candidate.seq === current.seq + 1 &&
          !candidate.discontinuity
        ) {
          next = candidate;
        }
      }
      return { prev, next };
    };

    const resolveCurrentPart = (): {
      part: LiveBoxesPart | null;
      localTime: number;
      filmedAtMs: number | null;
    } => {
      const currentTime = video.currentTime;
      let frag = activeFrag;
      if (
        !frag ||
        currentTime < frag.fragStart - 0.02 ||
        currentTime > frag.fragStart + frag.fragDuration + 0.02
      ) {
        for (const candidate of loadedFrags.values()) {
          if (
            currentTime >= candidate.fragStart - 0.02 &&
            currentTime <= candidate.fragStart + candidate.fragDuration + 0.02
          ) {
            frag = candidate;
            break;
          }
        }
      }
      if (frag) {
        const part = partsById.get(frag.partId) ?? null;
        const localTime = Math.max(
          0,
          Math.min(frag.fragDuration || 2.5, currentTime - frag.fragStart),
        );
        const baseMs = part ? part.filmed_at * 1000 : frag.pdtMs;
        return {
          part,
          localTime,
          filmedAtMs: baseMs != null ? baseMs + localTime * 1000 : null,
        };
      }

      if (nativeMode) {
        const startDate = readSafariStartDate(video);
        const startMs = startDate?.getTime();
        if (typeof startMs === "number" && Number.isFinite(startMs)) {
          const epochMs = startMs + currentTime * 1000;
          const match = resolvePartByEpoch([...partsById.values()], epochMs);
          if (match) {
            return {
              part: match.part,
              localTime: match.localTime,
              filmedAtMs: match.part.filmed_at * 1000 + match.localTime * 1000,
            };
          }
          return { part: null, localTime: 0, filmedAtMs: epochMs };
        }
      }

      const fallbackId = partOrder.at(-1);
      const fallbackPart = fallbackId
        ? (partsById.get(fallbackId) ?? null)
        : null;
      if (!fallbackPart) {
        return { part: null, localTime: 0, filmedAtMs: null };
      }
      return {
        part: fallbackPart,
        localTime: fallbackPart.duration,
        filmedAtMs: (fallbackPart.filmed_at + fallbackPart.duration) * 1000,
      };
    };

    const renderCurrentFrame = () => {
      if (disposed) {
        return;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
      }
      if (canvas.width === 0 || canvas.height === 0) {
        syncCanvasSize();
      }
      const vw = video.videoWidth || 1920;
      const vh = video.videoHeight || 1080;
      const { part, localTime, filmedAtMs } = resolveCurrentPart();
      const prefs = renderPrefsRef.current;

      if (!part) {
        drawOverlayFrame(ctx, canvas.width, canvas.height, vw, vh, {
          roi: lastKnownRoi,
          boxes: [],
          showRoi: prefs.showRoi,
          showBoxes: false,
          labels: prefs.labels,
        });
        return;
      }

      const { prev, next } = findNeighborParts(part);
      const { boxes, occupancy } = interpolateBoxes(part.frames, localTime, {
        prevLastFrame: prev?.frames.at(-1) ?? null,
        prevPartDuration: prev?.duration,
        nextFirstFrame: next?.frames[0] ?? null,
        partDuration: part.duration,
      });

      drawOverlayFrame(ctx, canvas.width, canvas.height, vw, vh, {
        roi: part.roi ?? lastKnownRoi,
        boxes,
        showRoi: prefs.showRoi,
        showBoxes: prefs.showBoxes,
        labels: prefs.labels,
      });

      const nowPerf = performance.now();
      if (filmedAtMs != null) {
        lastFilmedAtMs = filmedAtMs;
        if (!receivedFirstFrame && video.readyState >= 2) {
          receivedFirstFrame = true;
          setHasFrame(true);
          reportTelemetry(
            "video_load_event",
            "video",
            "ok",
            nowPerf - startedAt,
          );
        }
        if (nowPerf - lastUiUpdate >= 1000 || lastUiUpdate === 0) {
          lastUiUpdate = nowPerf;
          setDelaySeconds(
            Math.max(0, Math.round((Date.now() - filmedAtMs) / 1000)),
          );
          setFrameAt(filmedAtMs);
        }
      }

      if (
        occupancy &&
        filmedAtMs != null &&
        (occupancyChanged(lastOccupancy, occupancy) ||
          nowPerf - lastReadingPush >= 1000)
      ) {
        lastOccupancy = occupancy;
        lastReadingPush = nowPerf;
        emitFrameReading({
          occupancy,
          filmedAtMs,
          hasDetections: boxes.some((item) => item.inside_roi),
        });
      }
    };

    redrawRef.current = renderCurrentFrame;

    const scheduleNextFrame = () => {
      if (disposed) {
        return;
      }
      if (typeof video.requestVideoFrameCallback === "function") {
        vfcHandle = video.requestVideoFrameCallback(() => {
          vfcHandle = null;
          renderCurrentFrame();
          scheduleNextFrame();
        });
        return;
      }
      rafHandle = requestAnimationFrame(() => {
        rafHandle = null;
        renderCurrentFrame();
        scheduleNextFrame();
      });
    };

    const cleanupPlayer = () => {
      clearTimeout(retryTimer);
      clearInterval(nativePollTimer);
      if (hls) {
        hls.destroy();
        hls = null;
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute("src");
      video.load();
    };

    const triggerFallback = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      cleanupPlayer();
      emitFrameReading(null);
      emitFallbackToMjpeg();
    };

    const recordStall = () => {
      const now = performance.now();
      stallTimestamps.push(now);
      while (
        stallTimestamps.length > 0 &&
        now - stallTimestamps[0] > STALL_WINDOW_MS
      ) {
        stallTimestamps.shift();
      }
      if (stallTimestamps.length >= STALL_FALLBACK_COUNT) {
        triggerFallback();
      }
    };

    const syncNativePlaylist = async () => {
      if (disposed || pausedRef.current || document.hidden || !playlistUrl) {
        return;
      }
      try {
        const text = await fetchLiveHlsPlaylist(
          playlistUrl,
          abortController.signal,
        );
        for (const entry of parseHlsPlaylistParts(text).slice(-6)) {
          prefetchBoxes(entry.partId);
        }
      } catch {
        // Native video element manages its own retries; box prefetch tries next tick.
      }
    };

    const scheduleRetry = (fn: () => void, delayMs: number) => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(fn, delayMs);
    };

    const startPlayback = async () => {
      if (disposed || document.hidden) {
        return;
      }
      startedAt = performance.now();
      lastProgressAt = startedAt;
      setStatus(receivedFirstFrame ? "delayed" : "loading");

      let probe;
      try {
        probe = await probeLiveHlsOrigin(cameraId, abortController.signal);
      } catch {
        if (disposed || abortController.signal.aborted) {
          return;
        }
        fatalErrorCount += 1;
        if (fatalErrorCount >= MAX_FATAL_RETRIES) {
          triggerFallback();
          return;
        }
        setStatus("error");
        scheduleRetry(() => void startPlayback(), backoff);
        backoff = Math.min(backoff * 2, 15_000);
        return;
      }

      if (disposed) {
        return;
      }
      if (!probe.available) {
        if (probe.status === 404 || probe503Count >= MAX_PROBE_503_RETRIES) {
          triggerFallback();
          return;
        }
        probe503Count += 1;
        setStatus("loading");
        scheduleRetry(() => void startPlayback(), 2500);
        return;
      }

      origin = probe.origin;
      playlistUrl = probe.playlistUrl;
      probe503Count = 0;
      if (probe.playlistText) {
        for (const entry of parseHlsPlaylistParts(probe.playlistText).slice(
          -5,
        )) {
          prefetchBoxes(entry.partId);
        }
      }

      const HlsModule = await import("hls.js");
      if (disposed) {
        return;
      }
      const Hls = HlsModule.default;

      if (Hls.isSupported()) {
        nativeMode = false;
        const instance = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 5,
          maxLiveSyncPlaybackRate: 1.1,
          backBufferLength: 10,
          maxBufferLength: 12,
          maxBufferHole: 0.5,
        });
        hls = instance;
        hlsRef.current = instance;

        const rememberFrag = (fragData: {
          relurl?: string;
          url?: string;
          start: number;
          duration: number;
          programDateTime?: number | null;
        }): ActiveFragment | null => {
          const partId = extractPartIdFromUrl(
            fragData.relurl || fragData.url || "",
          );
          if (!partId) {
            return null;
          }
          const entry: ActiveFragment = {
            partId,
            fragStart: fragData.start,
            fragDuration: fragData.duration,
            pdtMs: fragData.programDateTime ?? null,
          };
          loadedFrags.set(partId, entry);
          if (loadedFrags.size > MAX_CACHED_PARTS) {
            const firstKey = loadedFrags.keys().next().value;
            if (firstKey) {
              loadedFrags.delete(firstKey);
            }
          }
          return entry;
        };

        instance.on(Hls.Events.FRAG_LOADING, (_event, data) => {
          const partId = extractPartIdFromUrl(
            data.frag.relurl || data.frag.url,
          );
          if (partId) {
            prefetchBoxes(partId);
          }
        });

        instance.on(Hls.Events.FRAG_LOADED, (_event, data) => {
          const entry = rememberFrag(data.frag);
          if (entry) {
            prefetchBoxes(entry.partId);
          }
        });

        instance.on(Hls.Events.FRAG_BUFFERED, (_event, data) => {
          rememberFrag(data.frag);
        });

        instance.on(Hls.Events.FRAG_CHANGED, (_event, data) => {
          const entry = rememberFrag(data.frag);
          if (!entry) {
            return;
          }
          activeFrag = entry;
          prefetchBoxes(entry.partId);
        });

        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (disposed) {
            return;
          }
          if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
            recordStall();
            return;
          }
          if (!data.fatal) {
            return;
          }
          reportTelemetry(
            "video_error",
            "video",
            "error",
            performance.now() - startedAt,
          );
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            instance.recoverMediaError();
            return;
          }
          fatalErrorCount += 1;
          if (fatalErrorCount >= MAX_FATAL_RETRIES) {
            triggerFallback();
            return;
          }
          setStatus("delayed");
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            scheduleRetry(() => {
              if (!disposed && !document.hidden) {
                instance.startLoad();
              }
            }, backoff);
            backoff = Math.min(backoff * 2, 15_000);
          }
        });

        instance.attachMedia(video);
        instance.loadSource(playlistUrl);
        if (!pausedRef.current) {
          void video.play().catch(() => {});
        }
        return;
      }

      // Safari on iPhone/iOS uses native HLS playback.
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        nativeMode = true;
        video.src = playlistUrl;
        if (!pausedRef.current) {
          void video.play().catch(() => {});
        }
        nativePollTimer = setInterval(() => void syncNativePlaylist(), 2000);
        return;
      }

      triggerFallback();
    };

    const onPlaying = () => {
      if (disposed) {
        return;
      }
      fatalErrorCount = 0;
      backoff = 1500;
      lastProgressAt = performance.now();
      if (!receivedFirstFrame) {
        receivedFirstFrame = true;
        setHasFrame(true);
        reportTelemetry(
          "video_load_event",
          "video",
          "ok",
          lastProgressAt - startedAt,
        );
      }
      setGap(0);
      setStatus("streaming");
    };

    const onWaiting = () => {
      if (!disposed && !pausedRef.current && receivedFirstFrame) {
        recordStall();
      }
    };

    const onNativeError = () => {
      if (disposed || !nativeMode) {
        return;
      }
      fatalErrorCount += 1;
      if (fatalErrorCount >= MAX_FATAL_RETRIES) {
        triggerFallback();
        return;
      }
      setStatus("error");
      scheduleRetry(() => {
        if (!disposed && !document.hidden) {
          video.src = playlistUrl;
          if (!pausedRef.current) {
            void video.play().catch(() => {});
          }
        }
      }, backoff);
      backoff = Math.min(backoff * 2, 15_000);
    };

    const healthTimer = setInterval(() => {
      if (disposed || pausedRef.current || document.hidden) {
        return;
      }
      const now = performance.now();
      const ct = video.currentTime;
      if (ct !== lastVideoTime && video.readyState >= 2 && !video.paused) {
        lastVideoTime = ct;
        lastProgressAt = now;
        if (!receivedFirstFrame) {
          receivedFirstFrame = true;
          setHasFrame(true);
        }
        setGap(0);
        setStatus("streaming");
        if (lastFilmedAtMs != null) {
          setDelaySeconds(
            Math.max(0, Math.round((Date.now() - lastFilmedAtMs) / 1000)),
          );
          setFrameAt(lastFilmedAtMs);
        }
        // Catch up if the browser drifted far behind the live edge.
        if (video.seekable.length > 0) {
          const edge = video.seekable.end(video.seekable.length - 1);
          if (edge - ct > CATCHUP_LAG_SECONDS) {
            seekToLiveEdge(video, hls);
          }
        }
        return;
      }

      const elapsed = now - lastProgressAt;
      if (elapsed >= 3000) {
        setGap(Math.floor(elapsed / 1000));
        setStatus("delayed");
      }
      if (!timeoutReported && elapsed >= 15_000) {
        reportTelemetry("video_loading_timeout", "video", "timeout", elapsed);
        timeoutReported = true;
      }
      if (elapsed >= 25_000) {
        triggerFallback();
      }
    }, 1000);

    const onVisibilityChange = () => {
      if (disposed) {
        return;
      }
      if (document.hidden) {
        video.pause();
        hls?.stopLoad();
        return;
      }
      if (!pausedRef.current) {
        if (hls) {
          hls.startLoad(-1);
          seekToLiveEdge(video, hls);
        } else if (nativeMode && playlistUrl) {
          seekToLiveEdge(video, null);
        }
        void video.play().catch(() => {});
      }
    };

    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("error", onNativeError);
    document.addEventListener("visibilitychange", onVisibilityChange);

    scheduleNextFrame();
    void startPlayback();

    return () => {
      disposed = true;
      redrawRef.current = null;
      abortController.abort();
      clearTimeout(retryTimer);
      clearInterval(nativePollTimer);
      clearInterval(healthTimer);
      resizeObserver?.disconnect();
      if (
        vfcHandle !== null &&
        typeof video.cancelVideoFrameCallback === "function"
      ) {
        video.cancelVideoFrameCallback(vfcHandle);
      }
      if (rafHandle !== null) {
        cancelAnimationFrame(rafHandle);
      }
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("error", onNativeError);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      cleanupPlayer();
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

function readSafariStartDate(video: HTMLVideoElement): Date | null {
  if ("getStartDate" in video && typeof video.getStartDate === "function") {
    const value: unknown = video.getStartDate();
    return value instanceof Date ? value : null;
  }
  return null;
}

function seekToLiveEdge(video: HTMLVideoElement, hls: HlsType | null): void {
  const syncPos = hls?.liveSyncPosition;
  if (typeof syncPos === "number" && Number.isFinite(syncPos) && syncPos > 0) {
    video.currentTime = syncPos;
    return;
  }
  if (video.seekable.length > 0) {
    const end = video.seekable.end(video.seekable.length - 1);
    const start = video.seekable.start(0);
    video.currentTime = Math.max(start, end - 3);
  }
}
