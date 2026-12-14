export const SEGMENT_COLORS = {
    noData: "#64748b",
    low: "#22c55e",
    medium: "#facc15",
    high: "#f97316",
    critical: "#ef4444",
};

export const CAMERA_TIER_COLORS = {
    unavailable: "#94a3b8",
    low: "#22c55e",
    medium: "#f59e0b",
    high: "#ef4444",
};

export const LAYER_LABELS = {
    cameras: "CCTV Live",
    segments: "Segmen jalan",
} as const;

export type MapLayerKey = keyof typeof LAYER_LABELS;

export type MapMode = "traffic";

export const MAP_MODES: { key: MapMode; label: string }[] = [
    { key: "traffic", label: "CCTV Live & Segmen" },
];

export const MODE_VISIBILITY: Record<MapMode, Record<MapLayerKey, boolean>> = {
    traffic: { cameras: true, segments: true },
};

export const DEFAULT_MAP_MODE: MapMode = "traffic";

export function isMapMode(value: unknown): value is MapMode {
    return value === "traffic";
}
