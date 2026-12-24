import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import ReconnectingWebSocket from "partysocket/ws";
import {
  fetchCameraEmissions,
  fetchCameras,
  getApiBase,
  getWsUrl,
} from "@/services/api";
import {
  type EmissionUpdate,
  type RealtimeSegmentEmission,
  type SegmentUpdateData,
} from "@/types";
import {
  isNewerSegment,
  validRealtimeSegment,
} from "@/utils/emissionAnalytics";
import {
  parseCameraEmissionMessage,
  parseSegmentUpdateMessage,
} from "@/utils/schemas";

const MAX_BACKOFF = 30000;
const INITIAL_BACKOFF = 1000;
const EMPTY_EMISSIONS = new Map<string, EmissionUpdate>();
const EMPTY_SEGMENT_EMISSIONS = new Map<string, RealtimeSegmentEmission>();

function timestampOf(value: Partial<EmissionUpdate>): number {
  const timestamp =
    value.updated_at ??
    value.processed_at ??
    value.captured_at ??
    value.timestamp;
  const parsed = timestamp ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function segmentTimestampOf(value: SegmentUpdateData): number {
  const timestamp = value.observed_at ?? value.calculated_at;
  const parsed = timestamp ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function useEmissions() {
  const queryClient = useQueryClient();
  const [emissionMap, setEmissionMap] =
    useState<Map<string, EmissionUpdate>>(EMPTY_EMISSIONS);
  const [segmentEmissionMap, setSegmentEmissionMap] = useState<
    Map<string, RealtimeSegmentEmission>
  >(EMPTY_SEGMENT_EMISSIONS);

  const [connectionStatus, setConnectionStatus] = useState<
    "connecting" | "connected" | "disconnected"
  >(() => (getWsUrl() ? "connecting" : "disconnected"));
  const [lastMessageAt, setLastMessageAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRef = useRef(new Map<string, number>());
  const segmentLatestRef = useRef(new Map<string, number>());
  const lastStampRef = useRef(0);

  useEffect(() => {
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
        const updates: [string, EmissionUpdate][] = [];
        for (const result of results) {
          if (result.status !== "fulfilled") {
            continue;
          }
          const latest = result.value.response.emissions[0];
          if (!latest) {
            continue;
          }
          const hydrated = {
            ...latest,
            camera_id: result.value.id,
            timestamp: latest.timestamp,
          } as EmissionUpdate;
          const time = timestampOf(hydrated);
          if (
            time > 0 &&
            time >= (latestRef.current.get(result.value.id) ?? 0)
          ) {
            latestRef.current.set(result.value.id, time);
            updates.push([result.value.id, hydrated]);
          }
        }
        if (updates.length > 0) {
          setEmissionMap((prev) => {
            const next = new Map(prev);
            for (const [id, item] of updates) {
              next.set(id, item);
            }
            return next;
          });
        }
      } catch {
        if (cancelled) {
          return;
        }
        setError("Gagal memuat data awal");
      }
    };
    void hydrate();

    const wsUrl = getWsUrl();
    if (!wsUrl) {
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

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
          const time = segmentTimestampOf(segment.data);
          if (
            time <= 0 ||
            time < (segmentLatestRef.current.get(segment.segment_id) ?? 0)
          ) {
            stamp(messageTime);
            return;
          }
          const analytical = {
            ...segment.data,
            segment_id: segment.segment_id,
          };
          if (validRealtimeSegment(analytical)) {
            setSegmentEmissionMap((previous) =>
              isNewerSegment(analytical, previous.get(segment.segment_id))
                ? new Map(previous).set(segment.segment_id, analytical)
                : previous,
            );
          }
          segmentLatestRef.current.set(segment.segment_id, time);
        } else if (
          typeof data === "object" &&
          data !== null &&
          (data as { type?: string }).type === "track_update"
        ) {
          // Boxes come from the MJPEG stream; ignore per-frame tracks.
          return;
        } else {
          const camera = parseCameraEmissionMessage(data);
          if (camera) {
            const time = timestampOf(camera);
            if (
              time <= 0 ||
              time < (latestRef.current.get(camera.camera_id) ?? 0)
            ) {
              stamp(messageTime);
              return;
            }
            latestRef.current.set(camera.camera_id, time);
            setEmissionMap((prev) =>
              new Map(prev).set(camera.camera_id, camera),
            );
          } else if (
            typeof data !== "object" ||
            data === null ||
            (data as { type?: string }).type !== "system_status"
          ) {
            setError("Pesan realtime tidak valid");
            return;
          }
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
      controller.abort();
      socket.close();
    };
  }, [queryClient]);

  return {
    emissionMap,
    segmentEmissionMap,
    connectionStatus,
    lastMessageAt,
    error,
  };
}
