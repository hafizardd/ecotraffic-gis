import { parseHlsPlaylistParts } from "@/utils/liveOverlay";
import { probeLiveHlsOrigin } from "./hls";

const RETRY_MS = 30_000;
// Longer than the widest normal gap between published parts (about 4 s).
const CONFIRM_MS = 8000;

async function fetchNewestPartId(
  cameraId: string,
  signal: AbortSignal,
): Promise<string | null> {
  try {
    const probe = await probeLiveHlsOrigin(cameraId, signal);
    return (
      parseHlsPlaylistParts(probe.playlistText ?? "").at(-1)?.partId ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Calls `onHealthy` once the HLS playlist is publishing new parts again. The
 * backend keeps serving the last playlist after its source stops, so a
 * successful response alone does not mean the video is moving.
 */
export function watchHlsRecovery({
  cameraId,
  delayMs,
  onHealthy,
  retryMs = RETRY_MS,
  confirmMs = CONFIRM_MS,
}: {
  cameraId: string;
  delayMs: number;
  onHealthy: () => void;
  retryMs?: number;
  confirmMs?: number;
}): () => void {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = (seenPartId: string | null, waitMs: number) => {
    timer = setTimeout(() => void check(seenPartId), waitMs);
  };

  const check = async (seenPartId: string | null) => {
    if (document.hidden) {
      schedule(null, retryMs);
      return;
    }
    const partId = await fetchNewestPartId(cameraId, abort.signal);
    if (abort.signal.aborted) {
      return;
    }
    if (partId && seenPartId && partId !== seenPartId) {
      onHealthy();
      return;
    }
    // A first good answer is confirmed soon; anything else waits its turn.
    const confirming = partId !== null && seenPartId === null;
    schedule(confirming ? partId : null, confirming ? confirmMs : retryMs);
  };

  schedule(null, delayMs);
  return () => {
    abort.abort();
    clearTimeout(timer);
  };
}
