"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import type { EmissionUpdate, RealtimeSegmentEmission } from "@/types";

export type CameraEmissions = Record<string, EmissionUpdate>;
export type SegmentEmissions = Record<string, RealtimeSegmentEmission>;

// useEmissions() writes these entries. Living in the query cache is what saves
// the last readings across a refresh, so an entry can be old: check its time.
export const CAMERA_EMISSIONS_KEY = ["live-camera-emissions"] as const;
export const SEGMENT_EMISSIONS_KEY = ["live-segment-emissions"] as const;

const EMPTY_CAMERAS: CameraEmissions = {};
const EMPTY_SEGMENTS: SegmentEmissions = {};

export function useCameraEmissions(): CameraEmissions {
  const { data } = useQuery<CameraEmissions>({
    queryKey: CAMERA_EMISSIONS_KEY,
    queryFn: skipToken,
  });
  return data ?? EMPTY_CAMERAS;
}

export function useSegmentEmissions(): SegmentEmissions {
  const { data } = useQuery<SegmentEmissions>({
    queryKey: SEGMENT_EMISSIONS_KEY,
    queryFn: skipToken,
  });
  return data ?? EMPTY_SEGMENTS;
}
