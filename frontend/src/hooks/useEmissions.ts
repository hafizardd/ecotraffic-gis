import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchCameraEmissions,
  fetchCameras,
  getApiBase,
  getWsUrl,
} from "@/services/api";
import {
  type EmissionUpdate,
  type RealtimeSegmentEmission,
  type SegmentUpdate,
  type SegmentUpdateData,
} from "@/types";
import {
  isNewerSegment,
  validRealtimeSegment,
} from "@/utils/emissionAnalytics";

const MAX_BACKOFF = 30000;
const INITIAL_BACKOFF = 1000;
const EMPTY_EMISSIONS = new Map<string, EmissionUpdate>();
const EMPTY_SEGMENTS = new Map<string, SegmentUpdate["data"]>();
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

function validCameraMessage(value: unknown): value is EmissionUpdate {
  if (!value || typeof value !== "object") {
    return false;
  }
  const item = value as Partial<EmissionUpdate>;
  return (
    typeof item.camera_id === "string" &&
    typeof item.timestamp === "string" &&
    typeof item.total_co2_g_per_min === "number"
  );
}

function validSegmentMessage(value: unknown): value is SegmentUpdate {
  if (!value || typeof value !== "object") {
    return false;
  }
  const item = value as Partial<SegmentUpdate>;
  return (
    item.type === "segment_update" &&
    typeof item.segment_id === "string" &&
    !!item.data &&
    typeof item.data === "object"
  );
}

export default function useEmissions() {
  const queryClient = useQueryClient();
  const [emissionMap, setEmissionMap] =
    useState<Map<string, EmissionUpdate>>(EMPTY_EMISSIONS);
  const [segmentMap, setSegmentMap] =
    useState<Map<string, SegmentUpdateData>>(EMPTY_SEGMENTS);
  const [segmentEmissionMap, setSegmentEmissionMap] = useState<
    Map<string, RealtimeSegmentEmission>
  >(EMPTY_SEGMENT_EMISSIONS);

  const [connectionStatus, setConnectionStatus] = useState<
    "connecting" | "connected" | "disconnected"
  >("connecting");
  const [lastMessageAt, setLastMessageAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRef = useRef(new Map<string, number>());
  const segmentLatestRef = useRef(new Map<string, number>());
  const lastStampRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let backoff = INITIAL_BACKOFF;
    let socket: WebSocket | undefined;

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

    const connect = () => {
      if (cancelled) {
        return;
      }
      const wsUrl = getWsUrl();
      if (!wsUrl) {
        setConnectionStatus("disconnected");
        return;
      }
      setConnectionStatus("connecting");
      const ws = new WebSocket(`${wsUrl}/ws/emissions`);
      socket = ws;
      ws.onopen = () => {
        if (cancelled) {
          return;
        }
        backoff = INITIAL_BACKOFF;
        setConnectionStatus("connected");
        setError(null);
      };
      ws.onmessage = (event) => {
        if (cancelled) {
          return;
        }
        try {
          const data = JSON.parse(String(event.data)) as
            SegmentUpdate | EmissionUpdate;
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
          if (validSegmentMessage(data)) {
            const segment = data;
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
            setSegmentMap((prev) => {
              const existing = prev.get(segment.segment_id) ?? {};
              const merged: SegmentUpdateData = {
                ...existing,
                ...segment.data,
              };
              return new Map(prev).set(segment.segment_id, merged);
            });
          } else if ((data as { type?: string }).type === "track_update") {
            // Boxes come from the MJPEG stream; ignore per-frame tracks.
            return;
          } else if (validCameraMessage(data)) {
            const time = timestampOf(data);
            if (
              time <= 0 ||
              time < (latestRef.current.get(data.camera_id) ?? 0)
            ) {
              stamp(messageTime);
              return;
            }
            latestRef.current.set(data.camera_id, time);
            setEmissionMap((prev) => new Map(prev).set(data.camera_id, data));
          } else if ((data as { type?: string }).type !== "system_status") {
            setError("Pesan realtime tidak valid");
            return;
          }
          stamp(messageTime);
        } catch {
          if (!cancelled) {
            setError("Pesan realtime tidak valid");
          }
        }
      };
      ws.onclose = () => {
        if (!cancelled) {
          setConnectionStatus("disconnected");
          timer = setTimeout(() => {
            backoff = Math.min(backoff * 2, MAX_BACKOFF);
            connect();
          }, backoff);
        }
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) {
        clearTimeout(timer);
      }
      socket?.close();
    };
  }, [queryClient]);

  return {
    emissionMap,
    segmentMap,
    segmentEmissionMap,
    connectionStatus,
    lastMessageAt,
    error,
  };
}
