import { useEffect, useRef, useState } from "react";
import {
  API_BASE,
  WS_URL,
  fetchCameraEmissions,
  fetchCameras,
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

function timestampOf(value: Partial<EmissionUpdate>): number {
  const timestamp =
    value.updated_at ??
    value.processed_at ??
    value.captured_at ??
    value.timestamp;
  return timestamp ? Date.parse(timestamp) : 0;
}

function segmentTimestampOf(value: SegmentUpdateData): number {
  const timestamp = value.observed_at ?? value.calculated_at;
  return timestamp ? Date.parse(timestamp) : 0;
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
  const [emissionMap, setEmissionMap] = useState<Map<string, EmissionUpdate>>(
    new Map(),
  );
  const [segmentMap, setSegmentMap] = useState<Map<string, SegmentUpdateData>>(
    new Map(),
  );
  const [segmentEmissionMap, setSegmentEmissionMap] = useState<
    Map<string, RealtimeSegmentEmission>
  >(new Map());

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
        if (!API_BASE) {
          throw new Error("API URL is not configured");
        }
        const cameras = await fetchCameras(controller.signal);
        for (const camera of cameras.features ?? []) {
          const id = camera.properties.camera_id;
          const response = await fetchCameraEmissions(id, 1, controller.signal);
          const latest = response.emissions[0];
          if (latest) {
            const hydrated = {
              ...latest,
              camera_id: id,
              timestamp: latest.timestamp,
            } as EmissionUpdate;
            const time = timestampOf(hydrated);
            if (time >= (latestRef.current.get(id) ?? 0)) {
              latestRef.current.set(id, time);
              setEmissionMap((prev) => new Map(prev).set(id, hydrated));
            }
          }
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
      if (!WS_URL) {
        setConnectionStatus("disconnected");
        return;
      }
      setConnectionStatus("connecting");
      const ws = new WebSocket(`${WS_URL}/ws/emissions`);
      socket = ws;
      ws.onopen = () => {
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
          // The "last update" stamp re-renders every consumer of this context;
          // one tick per second is all the header clock can show anyway.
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
            const time = segmentTimestampOf(segment.data);
            if (
              !Number.isFinite(time) ||
              time <= 0 ||
              time < (segmentLatestRef.current.get(segment.segment_id) ?? 0)
            ) {
              stamp(messageTime);
              return;
            }
            if (time > 0) {
              segmentLatestRef.current.set(segment.segment_id, time);
            }
            setSegmentMap((prev) => {
              const existing = prev.get(segment.segment_id) ?? {};
              const merged: SegmentUpdateData = {
                ...existing,
                ...segment.data,
              };
              return new Map(prev).set(segment.segment_id, merged);
            });
          } else if ((data as { type?: string }).type === "track_update") {
            // Older backends still fan out per-frame tracks; boxes come from
            // the MJPEG stream, so ignore them without touching React state.
            return;
          } else if (validCameraMessage(data)) {
            const time = timestampOf(data);
            if (time < (latestRef.current.get(data.camera_id) ?? 0)) {
              stamp(messageTime);
              return;
            }
            latestRef.current.set(data.camera_id, time);
            setEmissionMap((prev) => new Map(prev).set(data.camera_id, data));
          } else if (
            (data as { type?: string }).type !== "system_status" &&
            (data as { type?: string }).type !== "track_update"
          ) {
            // track_update is still published for backend consumers;
            // display comes from the MJPEG stream, so ignore it here.
            setError("Pesan realtime tidak valid");
            return;
          }
          stamp(messageTime);
        } catch {
          setError("Pesan realtime tidak valid");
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
  }, []);
  return {
    emissionMap,
    segmentMap,
    segmentEmissionMap,
    connectionStatus,
    lastMessageAt,
    error,
  };
}
