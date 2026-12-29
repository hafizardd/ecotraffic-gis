import { useEffect, useRef, useState } from "react";
import { useIsRestoring, useQueryClient } from "@tanstack/react-query";
import ReconnectingWebSocket from "partysocket/ws";
import {
  fetchCameraEmissions,
  fetchCameras,
  getApiBase,
  getWsUrl,
} from "@/services/api";
import type { EmissionUpdate } from "@/types";
import { isNewerSegment } from "@/utils/emissionAnalytics";
import {
  isValidRealtimeSegment,
  parseCameraEmissionMessage,
  parseSegmentUpdateMessage,
} from "@/utils/schemas";
import {
  CAMERA_EMISSIONS_KEY,
  SEGMENT_EMISSIONS_KEY,
  type CameraEmissions,
  type SegmentEmissions,
} from "./useLiveEmissions";

const MAX_BACKOFF = 30000;
const INITIAL_BACKOFF = 1000;

function timestampOf(value: Partial<EmissionUpdate>): number {
  const timestamp =
    value.updated_at ??
    value.processed_at ??
    value.captured_at ??
    value.timestamp;
  const parsed = timestamp ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Adds the readings that are at least as new as the ones already shown. */
function mergeCameraEmissions(
  previous: CameraEmissions,
  incoming: EmissionUpdate[],
): CameraEmissions {
  const next = { ...previous };
  for (const reading of incoming) {
    const time = timestampOf(reading);
    if (time > 0 && time >= timestampOf(next[reading.camera_id] ?? {})) {
      next[reading.camera_id] = reading;
    }
  }
  return next;
}

export default function useEmissions() {
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();
  const [connectionStatus, setConnectionStatus] = useState<
    "connecting" | "connected" | "disconnected"
  >(() => (getWsUrl() ? "connecting" : "disconnected"));
  const [lastMessageAt, setLastMessageAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const lastStampRef = useRef(0);

  useEffect(() => {
    // The saved camera list saves a round trip, so wait for it.
    if (isRestoring) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();

    const hydrate = async () => {
      try {
        if (!getApiBase()) {
          throw new Error("API URL is not configured");
        }
        // Share the cached camera list with useCameras() to avoid duplicate requests.
        const cameras = await queryClient.fetchQuery({
          queryKey: ["cameras"],
          queryFn: ({ signal }) => fetchCameras(signal),
          staleTime: 5 * 60 * 1000,
        });
        const cameraIds = (cameras.features ?? []).map(
          (camera) => camera.properties.camera_id,
        );
        const results = await Promise.allSettled(
          cameraIds.map(async (id) => ({
            id,
            response: await fetchCameraEmissions(id, 1, controller.signal),
          })),
        );
        if (cancelled) {
          return;
        }
        const updates: EmissionUpdate[] = [];
        for (const result of results) {
          if (result.status !== "fulfilled") {
            continue;
          }
          const latest = result.value.response.emissions[0];
          if (!latest) {
            continue;
          }
          updates.push({
            ...latest,
            camera_id: result.value.id,
            timestamp: latest.timestamp,
          });
        }
        queryClient.setQueryData<CameraEmissions>(
          CAMERA_EMISSIONS_KEY,
          (previous = {}) => mergeCameraEmissions(previous, updates),
        );
      } catch {
        if (cancelled) {
          return;
        }
        setError("Gagal memuat data awal");
      } finally {
        if (!cancelled) {
          setHydrated(true);
        }
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [queryClient, isRestoring]);

  useEffect(() => {
    const wsUrl = getWsUrl();
    if (!wsUrl) {
      return;
    }
    let cancelled = false;
    const socket = new ReconnectingWebSocket(`${wsUrl}/ws/emissions`, [], {
      minReconnectionDelay: INITIAL_BACKOFF,
      maxReconnectionDelay: MAX_BACKOFF,
    });
    socket.addEventListener("open", () => {
      if (cancelled) {
        return;
      }
      setConnectionStatus("connected");
      setError(null);
    });
    socket.addEventListener("message", (event) => {
      if (cancelled) {
        return;
      }
      try {
        const data: unknown = JSON.parse(String(event.data));
        // One tick per second is all the header clock can show.
        const nowMs = Date.now();
        const messageTime = new Date(nowMs).toISOString();
        const stamp = (value: string) => {
          if (nowMs - lastStampRef.current < 1000) {
            return;
          }
          lastStampRef.current = nowMs;
          setLastMessageAt(value);
        };
        const segment = parseSegmentUpdateMessage(data);
        if (segment) {
          const analytical = {
            ...segment.data,
            segment_id: segment.segment_id,
          };
          if (isValidRealtimeSegment(analytical)) {
            queryClient.setQueryData<SegmentEmissions>(
              SEGMENT_EMISSIONS_KEY,
              (previous = {}) =>
                isNewerSegment(analytical, previous[segment.segment_id])
                  ? { ...previous, [segment.segment_id]: analytical }
                  : previous,
            );
          }
          stamp(messageTime);
          return;
        }
        const messageType =
          typeof data === "object" && data !== null
            ? (data as { type?: unknown }).type
            : undefined;
        // Boxes come from the MJPEG stream; ignore per-frame tracks.
        if (messageType === "track_update") {
          return;
        }
        const camera = parseCameraEmissionMessage(data);
        if (camera) {
          queryClient.setQueryData<CameraEmissions>(
            CAMERA_EMISSIONS_KEY,
            (previous = {}) => mergeCameraEmissions(previous, [camera]),
          );
          stamp(messageTime);
          return;
        }
        if (messageType !== "system_status") {
          setError("Pesan realtime tidak valid");
          return;
        }
        stamp(messageTime);
      } catch {
        if (!cancelled) {
          setError("Pesan realtime tidak valid");
        }
      }
    });
    socket.addEventListener("close", () => {
      if (!cancelled) {
        setConnectionStatus("disconnected");
      }
    });
    return () => {
      cancelled = true;
      socket.close();
    };
  }, [queryClient]);

  return { connectionStatus, lastMessageAt, error, hydrated };
}
