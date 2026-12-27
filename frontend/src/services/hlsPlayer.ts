import type HlsType from "hls.js";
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
import {
  createStallTracker,
  isPictureStuck,
  type HlsFallbackReason,
} from "@/utils/liveRecovery";
import type { StreamStatus } from "@/utils/streamStatus";
import {
  fetchLiveHlsBoxes,
  fetchLiveHlsPlaylist,
  probeLiveHlsOrigin,
} from "./hls";
import { reportTelemetry } from "./telemetry";

interface ActiveFragment {
  partId: string;
  fragStart: number;
  fragDuration: number;
  pdtMs: number | null;
}

interface SafariVideoLike {
  currentTime: number;
  getStartDate?: () => Date;
}

interface OverlayRenderPrefs {
  showBoxes: boolean;
  showRoi: boolean;
  labels: Record<VehicleKey, string>;
}

interface HlsLiveControllerOptions {
  cameraId: string;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  initialPaused: boolean;
  initialPrefs: OverlayRenderPrefs;
  onStatus: (status: StreamStatus) => void;
  onGap: (gap: number) => void;
  onDelaySeconds: (seconds: number) => void;
  onHasFrame: (hasFrame: boolean) => void;
  onFrameAt: (timestampMs: number | null) => void;
  onFrameReading: (reading: LiveFrameReading | null) => void;
  onFallbackToMjpeg: (reason: HlsFallbackReason) => void;
}

export interface HlsLiveController {
  start: () => void;
  setPaused: (paused: boolean) => void;
  setRenderPrefs: (prefs: OverlayRenderPrefs) => void;
  destroy: () => void;
}

const MAX_CACHED_PARTS = 40;
const MAX_PROBE_503_RETRIES = 3;
const MAX_FATAL_RETRIES = 3;
// Seconds, not part counts: hls.js multiplies counts by the longest part, and
// parts vary from 2 s to 5 s, which would move the delay with them.
const LIVE_SYNC_SECONDS = 10;
// Catching up is a visible jump. Parts arrive up to 4 s at a time, so leave room
// for that and for a few stalls before jumping.
const MAX_LIVE_LAG_SECONDS = 20;
const UNSTICK_SEEK_SECONDS = 0.1;

function readSafariStartDate(video: HTMLVideoElement): Date | null {
  const candidate: SafariVideoLike = video;
  return typeof candidate.getStartDate === "function"
    ? candidate.getStartDate()
    : null;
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
    video.currentTime = Math.max(start, end - LIVE_SYNC_SECONDS);
  }
}

export function createHlsLiveController(
  options: HlsLiveControllerOptions,
): HlsLiveController {
  const { cameraId, video, canvas } = options;

  let disposed = false;
  let paused = options.initialPaused;
  let renderPrefs = options.initialPrefs;

  const abortController = new AbortController();
  const partsById = new Map<string, LiveBoxesPart>();
  const partOrder: string[] = [];
  const inflightParts = new Set<string>();
  const stalls = createStallTracker();
  const loadedFrags = new Map<string, ActiveFragment>();

  let hls: HlsType | null = null;
  let origin = "";
  let playlistUrl = "";
  let nativeMode = false;
  let starting = false;
  let loadStopped = false;
  let activeFrag: ActiveFragment | null = null;
  let lastKnownRoi: [number, number][] | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let nativePollTimer: ReturnType<typeof setInterval> | undefined;
  let healthTimer: ReturnType<typeof setInterval> | undefined;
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
        if (paused) {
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

    if (!part) {
      drawOverlayFrame(ctx, canvas.width, canvas.height, vw, vh, {
        roi: lastKnownRoi,
        boxes: [],
        showRoi: renderPrefs.showRoi,
        showBoxes: false,
        labels: renderPrefs.labels,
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
      showRoi: renderPrefs.showRoi,
      showBoxes: renderPrefs.showBoxes,
      labels: renderPrefs.labels,
    });

    const nowPerf = performance.now();
    if (filmedAtMs != null) {
      lastFilmedAtMs = filmedAtMs;
      if (!receivedFirstFrame && video.readyState >= 2) {
        receivedFirstFrame = true;
        options.onHasFrame(true);
        reportTelemetry("video_load_event", "video", "ok", nowPerf - startedAt);
      }
      if (nowPerf - lastUiUpdate >= 1000 || lastUiUpdate === 0) {
        lastUiUpdate = nowPerf;
        options.onDelaySeconds(
          Math.max(0, Math.round((Date.now() - filmedAtMs) / 1000)),
        );
        options.onFrameAt(filmedAtMs);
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
      options.onFrameReading({
        occupancy,
        filmedAtMs,
        hasDetections: boxes.some((item) => item.inside_roi),
      });
    }
  };

  const resizeObserver =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          syncCanvasSize();
          renderCurrentFrame();
        })
      : null;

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

  const scheduleRetry = (fn: () => void, delayMs: number) => {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(fn, delayMs);
  };

  const cleanupPlayer = () => {
    clearTimeout(retryTimer);
    clearInterval(nativePollTimer);
    if (hls) {
      hls.destroy();
      hls = null;
    }
    video.pause();
    video.removeAttribute("src");
    video.load();
  };

  const triggerFallback = (reason: HlsFallbackReason) => {
    if (disposed) {
      return;
    }
    reportTelemetry(
      `video_fallback_${reason}`,
      "video",
      "error",
      performance.now() - startedAt,
    );
    destroy();
    options.onFrameReading(null);
    options.onFallbackToMjpeg(reason);
  };

  /** Return to live after a pause or a hidden tab, without counting that time. */
  const resumeLive = () => {
    lastProgressAt = performance.now();
    timeoutReported = false;
    stalls.reset();
    if (!hls && !nativeMode) {
      // The page opened, or a retry came due, while the tab was hidden.
      if (!starting) {
        clearTimeout(retryTimer);
        void startPlayback();
      }
      return;
    }
    if (hls && loadStopped) {
      loadStopped = false;
      hls.startLoad(-1);
    }
    seekToLiveEdge(video, hls);
    void video.play().catch(() => {});
  };

  const syncNativePlaylist = async () => {
    if (disposed || paused || document.hidden || !playlistUrl) {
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
      // Native video manages its own retries; box prefetch tries next tick.
    }
  };

  const rememberFrag = (fragData: {
    relurl?: string;
    url?: string;
    start: number;
    duration: number;
    programDateTime?: number | null;
  }): ActiveFragment | null => {
    const partId = extractPartIdFromUrl(fragData.relurl || fragData.url || "");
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

  const startPlayback = async () => {
    if (disposed || document.hidden) {
      return;
    }
    starting = true;
    try {
      await openPlayer();
    } finally {
      starting = false;
    }
  };

  const openPlayer = async () => {
    startedAt = performance.now();
    lastProgressAt = startedAt;
    options.onStatus(receivedFirstFrame ? "delayed" : "loading");

    let probe;
    try {
      probe = await probeLiveHlsOrigin(cameraId, abortController.signal);
    } catch {
      if (disposed || abortController.signal.aborted) {
        return;
      }
      fatalErrorCount += 1;
      if (fatalErrorCount >= MAX_FATAL_RETRIES) {
        triggerFallback("player_error");
        return;
      }
      options.onStatus("error");
      scheduleRetry(() => void startPlayback(), backoff);
      backoff = Math.min(backoff * 2, 15_000);
      return;
    }

    if (disposed) {
      return;
    }
    if (!probe.available) {
      if (probe.status === 404 || probe503Count >= MAX_PROBE_503_RETRIES) {
        triggerFallback("unavailable");
        return;
      }
      probe503Count += 1;
      options.onStatus("loading");
      scheduleRetry(() => void startPlayback(), 2500);
      return;
    }

    origin = probe.origin;
    playlistUrl = probe.playlistUrl;
    probe503Count = 0;
    if (probe.playlistText) {
      for (const entry of parseHlsPlaylistParts(probe.playlistText).slice(-5)) {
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
        liveSyncDuration: LIVE_SYNC_SECONDS,
        liveMaxLatencyDuration: MAX_LIVE_LAG_SECONDS,
        backBufferLength: 10,
        maxBufferLength: MAX_LIVE_LAG_SECONDS,
        maxBufferHole: 0.5,
      });
      hls = instance;

      instance.on(Hls.Events.FRAG_LOADING, (_event, data) => {
        const partId = extractPartIdFromUrl(data.frag.relurl || data.frag.url);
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
          triggerFallback("player_error");
          return;
        }
        options.onStatus("delayed");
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
      if (!paused) {
        void video.play().catch(() => {});
      }
      return;
    }

    // Safari on iPhone/iOS uses native HLS playback.
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      nativeMode = true;
      video.src = playlistUrl;
      if (!paused) {
        void video.play().catch(() => {});
      }
      nativePollTimer = setInterval(() => void syncNativePlaylist(), 2000);
      return;
    }

    triggerFallback("unsupported");
  };

  const onPlaying = () => {
    if (disposed) {
      return;
    }
    fatalErrorCount = 0;
    backoff = 1500;
    stalls.end();
    lastProgressAt = performance.now();
    if (!receivedFirstFrame) {
      receivedFirstFrame = true;
      options.onHasFrame(true);
      reportTelemetry(
        "video_load_event",
        "video",
        "ok",
        lastProgressAt - startedAt,
      );
    }
    options.onGap(0);
    options.onStatus("streaming");
  };

  const onWaiting = () => {
    // Seeking also fires `waiting`, but nothing ran dry.
    if (disposed || paused || !receivedFirstFrame || video.seeking) {
      return;
    }
    if (stalls.begin(performance.now())) {
      triggerFallback("stalls");
    }
  };

  const onNativeError = () => {
    if (disposed || !nativeMode) {
      return;
    }
    fatalErrorCount += 1;
    if (fatalErrorCount >= MAX_FATAL_RETRIES) {
      triggerFallback("player_error");
      return;
    }
    options.onStatus("error");
    scheduleRetry(() => {
      if (!disposed && !document.hidden) {
        video.src = playlistUrl;
        if (!paused) {
          void video.play().catch(() => {});
        }
      }
    }, backoff);
    backoff = Math.min(backoff * 2, 15_000);
  };

  const onVisibilityChange = () => {
    if (disposed) {
      return;
    }
    if (document.hidden) {
      video.pause();
      if (hls) {
        hls.stopLoad();
        loadStopped = true;
      }
      return;
    }
    if (!paused) {
      resumeLive();
    }
  };

  const tickHealth = () => {
    if (disposed || paused || document.hidden) {
      return;
    }
    const now = performance.now();
    const ct = video.currentTime;
    if (ct !== lastVideoTime && video.readyState >= 2 && !video.paused) {
      lastVideoTime = ct;
      lastProgressAt = now;
      if (!receivedFirstFrame) {
        receivedFirstFrame = true;
        options.onHasFrame(true);
      }
      options.onGap(0);
      options.onStatus("streaming");
      if (lastFilmedAtMs != null) {
        options.onDelaySeconds(
          Math.max(0, Math.round((Date.now() - lastFilmedAtMs) / 1000)),
        );
        options.onFrameAt(lastFilmedAtMs);
      }
      // hls.js does this itself through liveMaxLatencyDuration.
      if (nativeMode && video.seekable.length > 0) {
        const edge = video.seekable.end(video.seekable.length - 1);
        if (edge - ct > MAX_LIVE_LAG_SECONDS) {
          seekToLiveEdge(video, null);
        }
      }
      return;
    }

    if (receivedFirstFrame && stalls.frozenSecond(now)) {
      triggerFallback("stalls");
      return;
    }
    const elapsed = now - lastProgressAt;
    if (
      receivedFirstFrame &&
      !video.seeking &&
      isPictureStuck(video.buffered, ct, elapsed)
    ) {
      // A tiny seek restarts the decoder. hls.js only does this next to a gap.
      video.currentTime = ct + UNSTICK_SEEK_SECONDS;
      // The seek itself is not progress: keep counting if it did not help.
      lastVideoTime = video.currentTime;
    }
    if (elapsed >= 3000) {
      options.onGap(Math.floor(elapsed / 1000));
      options.onStatus("delayed");
    }
    if (!timeoutReported && elapsed >= 15_000) {
      reportTelemetry("video_loading_timeout", "video", "timeout", elapsed);
      timeoutReported = true;
    }
    if (elapsed >= 25_000) {
      triggerFallback("no_progress");
    }
  };

  const start = () => {
    resizeObserver?.observe(canvas);
    syncCanvasSize();
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("error", onNativeError);
    document.addEventListener("visibilitychange", onVisibilityChange);
    healthTimer = setInterval(tickHealth, 1000);
    scheduleNextFrame();
    void startPlayback();
  };

  const setPaused = (nextPaused: boolean) => {
    const wasPaused = paused;
    paused = nextPaused;
    if (disposed) {
      return;
    }
    if (nextPaused) {
      video.pause();
      renderCurrentFrame();
      return;
    }
    if (wasPaused && !document.hidden) {
      resumeLive();
    }
  };

  const setRenderPrefs = (nextPrefs: OverlayRenderPrefs) => {
    renderPrefs = nextPrefs;
    if (!disposed) {
      renderCurrentFrame();
    }
  };

  const destroy = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    abortController.abort();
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

  return { start, setPaused, setRenderPrefs, destroy };
}
