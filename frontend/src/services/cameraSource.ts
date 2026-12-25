import { getApiBase } from "./api";
import { observedFetch } from "./telemetry";

export type CameraSourceState = "online" | "offline";

/**
 * Ask the backend whether it can reach the city CCTV feed. Throws when the
 * answer says nothing about the camera (for example the backend itself is
 * down), so an outage on our side is not reported as a dead camera.
 */
export async function fetchCameraSourceState(
  cameraId: string,
  signal?: AbortSignal,
): Promise<CameraSourceState> {
  const response = await observedFetch(
    `${getApiBase()}/api/cameras/${encodeURIComponent(cameraId)}/live/playlist.m3u8`,
    { signal, cache: "no-store" },
  );
  if (response.ok) {
    return "online";
  }
  if (response.status === 503) {
    const body = (await response.json().catch(() => null)) as {
      detail?: unknown;
    } | null;
    if (
      typeof body?.detail === "string" &&
      body.detail.startsWith("Upstream stream unavailable")
    ) {
      return "offline";
    }
  }
  throw new Error(`Camera source state unknown (${response.status})`);
}
