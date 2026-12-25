export type StreamStatus = "loading" | "streaming" | "delayed" | "error";

// Show filming lag in the split HUD bar once it is at least 2 seconds behind wall time.
const LIVE_DELAY_DISPLAY_MIN_SECONDS = 2;

export function resolveFeedBadgeLabel(
  paused: boolean,
  status: StreamStatus,
  gap: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (paused) {
    return t("feed.status.paused");
  }
  if (status === "streaming") {
    return t("feed.status.live");
  }
  if (status === "error") {
    return t("feed.status.offline");
  }
  if (status === "delayed") {
    return gap > 0
      ? t("status.delayedWithGap", { n: gap })
      : t("feed.status.delayed");
  }
  return t("feed.status.connecting");
}

export function resolveFeedLagLabel(
  paused: boolean,
  status: StreamStatus,
  delaySeconds: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string | null {
  if (
    paused ||
    status !== "streaming" ||
    delaySeconds < LIVE_DELAY_DISPLAY_MIN_SECONDS
  ) {
    return null;
  }
  return t("feed.status.lag", { n: delaySeconds });
}
