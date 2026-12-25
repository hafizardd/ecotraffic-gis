export type StreamStatus = "loading" | "streaming" | "delayed" | "error";

// Show filming lag next to "Live" once it is at least 2 seconds behind wall time.
const LIVE_DELAY_DISPLAY_MIN_SECONDS = 2;

export function resolveFeedBadgeLabel(
  paused: boolean,
  status: StreamStatus,
  gap: number,
  delaySeconds: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (paused) {
    return t("feed.status.paused");
  }
  if (status === "streaming") {
    return delaySeconds >= LIVE_DELAY_DISPLAY_MIN_SECONDS
      ? t("feed.status.liveDelayed", { n: delaySeconds })
      : t("feed.status.live");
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
