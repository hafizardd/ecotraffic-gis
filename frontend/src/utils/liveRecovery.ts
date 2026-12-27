export type HlsFallbackReason =
  "stalls" | "no_progress" | "player_error" | "unavailable" | "unsupported";

const STALL_LIMIT = 5;
const STALL_WINDOW_MS = 35_000;
// A few long pauses are as bad as many short ones.
const FROZEN_LIMIT_SECONDS = 20;
const FROZEN_WINDOW_MS = 60_000;

const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 300_000;
// HLS that lasted this long counts as recovered, so the next wait starts over.
const STABLE_MS = 300_000;

// Long enough that ordinary pauses clear by themselves first.
const STUCK_AFTER_MS = 2000;
const STUCK_MIN_AHEAD_SECONDS = 1;

/**
 * True when the picture stands still although the next video is already loaded.
 * The browser's decoder can stop like this, and loading more does not restart it.
 */
export function isPictureStuck(
  buffered: Pick<TimeRanges, "length" | "start" | "end">,
  currentTime: number,
  stillMs: number,
): boolean {
  if (stillMs < STUCK_AFTER_MS) {
    return false;
  }
  for (let i = 0; i < buffered.length; i += 1) {
    if (buffered.start(i) <= currentTime && currentTime < buffered.end(i)) {
      return buffered.end(i) - currentTime >= STUCK_MIN_AHEAD_SECONDS;
    }
  }
  return false;
}

export interface StallTracker {
  /** Record that playback ran dry. True once stalls are too frequent. */
  begin: (nowMs: number) => boolean;
  /** Record one second without movement. True once a third of a minute froze. */
  frozenSecond: (nowMs: number) => boolean;
  /** Playback moved again, so the next `begin` is a new stall. */
  end: () => void;
  reset: () => void;
}

/** Counts each stall once, however many events the browser fires for it. */
export function createStallTracker(): StallTracker {
  let stalled = false;
  let startedAt: number[] = [];
  let frozenAt: number[] = [];
  return {
    begin: (nowMs) => {
      if (stalled) {
        return false;
      }
      stalled = true;
      startedAt = startedAt.filter((at) => nowMs - at <= STALL_WINDOW_MS);
      startedAt.push(nowMs);
      return startedAt.length >= STALL_LIMIT;
    },
    frozenSecond: (nowMs) => {
      frozenAt = frozenAt.filter((at) => nowMs - at <= FROZEN_WINDOW_MS);
      frozenAt.push(nowMs);
      return frozenAt.length >= FROZEN_LIMIT_SECONDS;
    },
    end: () => {
      stalled = false;
    },
    reset: () => {
      stalled = false;
      startedAt = [];
      frozenAt = [];
    },
  };
}

/** Consecutive short-lived HLS attempts, including the one that just ended. */
export function nextFallbackCount(previous: number, hlsRanMs: number): number {
  return hlsRanMs >= STABLE_MS ? 1 : previous + 1;
}

/** How long to stay on MJPEG before checking HLS again: 30 s, doubling to 5 min. */
export function hlsRetryDelayMs(fallbackCount: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** (fallbackCount - 1), RETRY_MAX_MS);
}
