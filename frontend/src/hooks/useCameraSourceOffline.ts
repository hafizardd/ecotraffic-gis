"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchCameraSourceState } from "@/services/cameraSource";

const RECHECK_MS = 15_000;

/** True while the backend cannot reach the camera. Only asks when `enabled`. */
export function useCameraSourceOffline(
  cameraId: string | null,
  enabled: boolean,
): boolean {
  const active = enabled && Boolean(cameraId);
  const { data } = useQuery({
    queryKey: ["camera-source", cameraId],
    queryFn: ({ signal }) => fetchCameraSourceState(cameraId as string, signal),
    enabled: active,
    refetchInterval: RECHECK_MS,
    retry: false,
  });
  return active && data === "offline";
}
