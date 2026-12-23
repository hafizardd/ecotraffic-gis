"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchCameras } from "@/services/api";
import type { CameraFeature } from "@/types";

const EMPTY_CAMERAS: CameraFeature[] = [];

export default function useCameras() {
  const { data, isPending, error } = useQuery({
    queryKey: ["cameras"],
    queryFn: ({ signal }) => fetchCameras(signal),
    staleTime: 5 * 60_000,
  });

  return {
    cameras: data?.features ?? EMPTY_CAMERAS,
    loading: isPending,
    error: error instanceof Error ? error : null,
  };
}
