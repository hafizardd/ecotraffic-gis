"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchSegmentsGeoJSON } from "@/services/api";
import type { SegmentFeature } from "@/types";

const EMPTY_SEGMENTS: SegmentFeature[] = [];

export default function useSegments() {
  const { data, isPending, error } = useQuery({
    queryKey: ["segments"],
    queryFn: ({ signal }) => fetchSegmentsGeoJSON(signal),
    staleTime: 5 * 60_000,
  });

  return {
    segments: data?.features ?? EMPTY_SEGMENTS,
    loading: isPending,
    error: error instanceof Error ? error : null,
  };
}
