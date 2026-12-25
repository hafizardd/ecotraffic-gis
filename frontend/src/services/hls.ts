import type { LiveBoxesPart } from "@/utils/liveOverlay";
import { getApiBase } from "./api";
import { observedFetch } from "./telemetry";

export interface HlsProbeResult {
  available: boolean;
  status: number;
  /** Empty string when served through the same-origin Cloudflare Worker. */
  origin: string;
  playlistUrl: string;
  playlistText?: string;
}

function liveHlsPlaylistPath(cameraId: string): string {
  return `/api/cameras/${encodeURIComponent(cameraId)}/hls/playlist.m3u8`;
}

function liveHlsBoxesPath(cameraId: string, partId: string): string {
  return `/api/cameras/${encodeURIComponent(cameraId)}/hls/parts/${encodeURIComponent(partId)}.json`;
}

function shouldUseEdgeForLiveVideo(): boolean {
  return (
    process.env.NEXT_PUBLIC_EDGE_CACHE === "true" &&
    process.env.NEXT_PUBLIC_LIVE_VIDEO_EDGE_CACHE !== "false"
  );
}

/**
 * Probe the published 25 FPS HLS playlist through the Cloudflare Worker edge
 * cache when enabled, falling back transparently to the backend origin if the
 * Worker did not answer (for example after hitting its daily request quota).
 */
export async function probeLiveHlsOrigin(
  cameraId: string,
  signal?: AbortSignal,
): Promise<HlsProbeResult> {
  const path = liveHlsPlaylistPath(cameraId);
  if (shouldUseEdgeForLiveVideo()) {
    try {
      const edgeResponse = await observedFetch(path, {
        signal,
        headers: { accept: "application/vnd.apple.mpegurl" },
      });
      if (edgeResponse.headers.has("x-edge-cache")) {
        if (edgeResponse.ok) {
          return {
            available: true,
            status: edgeResponse.status,
            origin: "",
            playlistUrl: path,
            playlistText: await edgeResponse.text(),
          };
        }
        return {
          available: false,
          status: edgeResponse.status,
          origin: "",
          playlistUrl: path,
        };
      }
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
    }
  }

  const apiBase = getApiBase();
  if (!apiBase) {
    throw new Error("API unavailable");
  }
  const directUrl = `${apiBase}${path}`;
  const response = await observedFetch(directUrl, {
    signal,
    headers: { accept: "application/vnd.apple.mpegurl" },
  });
  if (!response.ok) {
    return {
      available: false,
      status: response.status,
      origin: apiBase,
      playlistUrl: directUrl,
    };
  }
  return {
    available: true,
    status: response.status,
    origin: apiBase,
    playlistUrl: directUrl,
    playlistText: await response.text(),
  };
}

export async function fetchLiveHlsPlaylist(
  playlistUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await observedFetch(playlistUrl, {
    signal,
    headers: { accept: "application/vnd.apple.mpegurl" },
  });
  if (!response.ok) {
    throw new Error(`Playlist unavailable (${response.status})`);
  }
  return response.text();
}

export async function fetchLiveHlsBoxes(
  origin: string,
  cameraId: string,
  partId: string,
  signal?: AbortSignal,
): Promise<LiveBoxesPart | null> {
  const path = liveHlsBoxesPath(cameraId, partId);
  if (origin === "") {
    const edgeResponse = await observedFetch(path, {
      signal,
      headers: { accept: "application/json" },
    });
    if (edgeResponse.headers.has("x-edge-cache")) {
      if (!edgeResponse.ok) {
        return null;
      }
      return (await edgeResponse.json()) as LiveBoxesPart;
    }
  }

  const base = origin || getApiBase();
  if (!base) {
    return null;
  }
  const response = await observedFetch(`${base}${path}`, {
    signal,
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    return null;
  }
  return (await response.json()) as LiveBoxesPart;
}
