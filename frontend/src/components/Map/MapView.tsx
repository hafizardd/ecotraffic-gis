"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, MapPinned, TriangleAlert } from "lucide-react";
import Map, { MapRef, NavigationControl, Source, Layer, Popup, type MapLayerMouseEvent } from "react-map-gl/maplibre";
import maplibregl from "maplibre-gl";
import SidePanel from "../Panel/SidePanel";
import SegmentPanel from "../Panel/SegmentPanel";
import MapLegend from "./MapLegend";
import { getCameraTier } from "@/utils/markerColor";
import useCameras from "@/hooks/useCameras";
import { CameraFeature } from "@/types";
import { useEmissionsContext } from "@/context/EmissionsContext";
import useSegments from "@/hooks/useSegments";
import MapControlDeck from "./MapControlDeck";
import { fmtIntId } from "@/utils/format";
import { resolveBasemapStyle, type BasemapStyle } from "@/utils/basemap";
import { setSelection } from "@/utils/selectionStore";
import {
    SEGMENT_COLORS,
    CAMERA_TIER_COLORS,
    type MapLayerKey,
} from "@/constants/mapColors";

const TIER_NUM: Record<string, number> = { unavailable: 0, low: 1, medium: 2, high: 3 };
const FRESHNESS_NUM: Record<string, number> = { fresh: 0, aging: 1, stale: 2, unknown: 3 };

const SEGMENT_BUCKET_COLORS = [
    { color: SEGMENT_COLORS.noData, label: "Tidak tersedia" },
    { color: SEGMENT_COLORS.low, label: "< 1.000 g/hr" },
    { color: SEGMENT_COLORS.medium, label: "1.000-4.999" },
    { color: SEGMENT_COLORS.high, label: "5.000-19.999" },
    { color: SEGMENT_COLORS.critical, label: "\u2265 20.000" },
];

export default function MapView() {
    const { cameras, loading, error } = useCameras();
    const { emissionMap, segmentMap } = useEmissionsContext();
    const { segments, loading: segmentsLoading, error: segmentsError } = useSegments();
    const [selectedCamera, setSelectedCamera] = useState<CameraFeature | null>(null);
    const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
    const [hoveredSegmentId, setHoveredSegmentId] = useState<string | null>(null);
    const [hoveredCamera, setHoveredCamera] = useState<CameraFeature | null>(null);
    const [hoveredPoint, setHoveredPoint] = useState<[number, number] | null>(null);
    const [style, setStyle] = useState<BasemapStyle>("light");
    const [mapReady, setMapReady] = useState(false);
    const [basemapFallback, setBasemapFallback] = useState(false);
    const [basemapError, setBasemapError] = useState<string | null>(null);
    const [layerVisibility, setLayerVisibility] = useState<Record<MapLayerKey, boolean>>({
        cameras: true,
        segments: true,
    });
    const hasAutoFocusedRef = useRef(false);
    const mapRef = useRef<MapRef>(null);
    const mapAreaRef = useRef<HTMLDivElement>(null);
    const mapStyleUrl = resolveBasemapStyle(style, basemapFallback);

    useEffect(() => {
        const area = mapAreaRef.current;
        if (!area) return;
        const observer = new ResizeObserver(() => mapRef.current?.resize());
        observer.observe(area);
        return () => observer.disconnect();
    }, []);

    // Auto-select and center on the live tracked camera once loaded.
    useEffect(() => {
        if (hasAutoFocusedRef.current || cameras.length === 0) return;
        const primary = cameras[0];
        hasAutoFocusedRef.current = true;
        setSelectedCamera(primary);
        if (mapReady && primary.geometry?.coordinates) {
            mapRef.current?.flyTo({
                center: primary.geometry.coordinates as [number, number],
                zoom: 16,
                duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800,
            });
        }
    }, [cameras, mapReady]);

    // If map becomes ready after cameras loaded, center once on the primary live camera.
    useEffect(() => {
        if (!mapReady || cameras.length === 0) return;
        const primary = cameras[0];
        if (!primary.geometry?.coordinates) return;
        mapRef.current?.flyTo({
            center: primary.geometry.coordinates as [number, number],
            zoom: 16,
            duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800,
        });
    }, [mapReady, cameras]);

    // Single source of truth for the selection/panel state consumed by Bang Jo.
    useEffect(() => {
        setSelection({
            segmentId: selectedSegmentId,
            hexId: null,
            stopId: null,
            cameraId: selectedCamera?.properties.camera_id ?? null,
            activityHour: null,
            profileDay: null,
            activityTimeMode: "live",
        });
    }, [selectedSegmentId, selectedCamera]);

    useEffect(() => () => {
        setSelection({ segmentId: null, hexId: null, stopId: null, cameraId: null, isPanelOpen: false });
    }, []);

    const cameraGeoJSON = useMemo(() => ({
        type: "FeatureCollection" as const,
        features: cameras.map((camera) => {
            const live = emissionMap.get(camera.properties.camera_id);
            const co2 = live?.total_co2_g_per_min ?? null;
            const tier = getCameraTier(co2);
            const freshness = live?.freshness_status ?? camera.properties.freshness_status ?? "unknown";
            return {
                type: "Feature" as const,
                geometry: camera.geometry,
                properties: {
                    camera_id: camera.properties.camera_id,
                    tier: TIER_NUM[tier],
                    freshness: FRESHNESS_NUM[freshness],
                },
            };
        }),
    }), [cameras, emissionMap]);

    const segmentGeoJSON = useMemo(() => ({
        type: "FeatureCollection" as const,
        features: segments.map((segment) => {
            const update = segmentMap.get(segment.properties.segment_id);
            const pollutantTotals = update?.pollutant_totals ?? segment.properties.pollutant_totals;
            const calculatedTotal = pollutantTotals ? Object.values(pollutantTotals).reduce((sum, value) => sum + Number(value), 0) : null;
            return { ...segment, properties: { ...segment.properties, ...update, total_emission_g_h: update?.total_emission_g_h ?? segment.properties.total_emission_g_h ?? calculatedTotal } };
        }),
    }), [segments, segmentMap]);

    const camerasById = useMemo(() => new globalThis.Map(cameras.map((camera) => [camera.properties.camera_id, camera])), [cameras]);

    const hoverFrame = useRef<number | null>(null);
    useEffect(() => () => {
        if (hoverFrame.current != null) cancelAnimationFrame(hoverFrame.current);
    }, []);

    const handleMouseMove = useCallback((event: MapLayerMouseEvent) => {
        const segmentId = event.features?.find((item) => item.layer?.id === "segments-line")?.properties?.segment_id ?? null;
        const cameraFeature = event.features?.find((item) => item.layer?.id === "camera-points");
        let camera: CameraFeature | null = null;
        let coords: [number, number] | null = null;
        if (cameraFeature?.properties?.camera_id) {
            camera = camerasById.get(String(cameraFeature.properties.camera_id)) ?? null;
            coords = camera ? (cameraFeature.geometry as unknown as { coordinates: [number, number] }).coordinates : null;
        }

        if (hoverFrame.current != null) return;
        hoverFrame.current = requestAnimationFrame(() => {
            hoverFrame.current = null;
            setHoveredSegmentId((prev) => (prev === segmentId ? prev : segmentId));
            setHoveredCamera((prev) => (prev === camera ? prev : camera));
            setHoveredPoint((prev) => {
                if (prev === coords) return prev;
                if (prev && coords && prev[0] === coords[0] && prev[1] === coords[1]) return prev;
                return coords;
            });
        });
    }, [camerasById]);

    const isAnyPanelOpen = Boolean(selectedCamera || selectedSegmentId);

    const changeBasemap = (next: BasemapStyle) => {
        if (next === style) return;
        setBasemapFallback(false);
        setBasemapError(null);
        setStyle(next);
    };

    const changeLayerVisibility = (layer: MapLayerKey, next: boolean) => {
        setLayerVisibility((current) => ({ ...current, [layer]: next }));
        if (next) return;
        if (layer === "cameras") { setSelectedCamera(null); setHoveredCamera(null); setHoveredPoint(null); }
        if (layer === "segments") { setSelectedSegmentId(null); setHoveredSegmentId(null); }
    };

    const interactiveLayerIds = [
        ...(layerVisibility.segments ? ["segments-line"] : []),
        ...(layerVisibility.cameras ? ["camera-points"] : []),
    ];

    const activeLayerCount = (Object.keys(layerVisibility) as MapLayerKey[]).filter((key) => layerVisibility[key]).length;
    let mapNotice: { tone: "info" | "loading" | "warning" | "error"; title: string; detail?: string } | null = null;
    if (activeLayerCount === 0) {
        mapNotice = { tone: "info", title: "Semua layer dinonaktifkan", detail: "Aktifkan layer melalui kontrol Layer." };
    } else if (layerVisibility.cameras && loading) {
        mapNotice = { tone: "loading", title: "Memuat CCTV Live" };
    } else if (layerVisibility.cameras && error) {
        mapNotice = { tone: "error", title: "CCTV Live tidak tersedia", detail: error.message };
    } else if (layerVisibility.segments && segmentsLoading) {
        mapNotice = { tone: "loading", title: "Memuat segmen jalan" };
    } else if (layerVisibility.segments && segmentsError) {
        mapNotice = { tone: "error", title: "Segmen jalan tidak tersedia", detail: segmentsError.message };
    } else if (layerVisibility.cameras && layerVisibility.segments && cameras.length === 0 && segments.length === 0) {
        mapNotice = { tone: "info", title: "Belum ada kamera live aktif" };
    }

    return (
        <div className={`flex h-full min-h-0 w-full gap-3 ${isAnyPanelOpen ? "max-[760px]:[&>div:first-child]:hidden" : ""}`}>
            <div className="relative h-full min-w-0 flex-1 overflow-hidden rounded-(--radius-map) border border-(--border) bg-(--surface-sunken) shadow-[0_14px_36px_rgba(1,9,13,0.2)]" ref={mapAreaRef} data-map-mode="traffic">
                <Map
                    ref={mapRef}
                    mapLib={maplibregl}
                    mapStyle={mapStyleUrl}
                    initialViewState={{ longitude: 110.3913, latitude: -7.8014, zoom: 15.5 }}
                    style={{ height: "100%", width: "100%" }}
                    interactiveLayerIds={interactiveLayerIds}
                    onLoad={() => { setMapReady(true); setBasemapError(null); }}
                    onError={() => {
                        if (!mapReady) {
                            if (!basemapFallback) {
                                setBasemapFallback(true);
                                return;
                            }
                            setBasemapError("Basemap tidak dapat dimuat.");
                        }
                    }}
                    onMouseMove={handleMouseMove}
                    onMouseLeave={() => { setHoveredSegmentId(null); setHoveredCamera(null); setHoveredPoint(null); }}
                    onClick={(event) => {
                        const camera = event.features?.find((item) => item.layer?.id === "camera-points");
                        if (camera?.properties?.camera_id) {
                            const found = camerasById.get(String(camera.properties.camera_id));
                            if (found) {
                                setSelectedCamera(found);
                                setSelectedSegmentId(null);
                                setHoveredCamera(null);
                                setHoveredPoint(null);
                                return;
                            }
                        }
                        const feature = event.features?.find((item) => item.layer?.id === "segments-line");
                        if (feature?.properties?.segment_id) {
                            setSelectedSegmentId(feature.properties.segment_id);
                            setSelectedCamera(null);
                        }
                    }}
                >
                    <NavigationControl position="top-right" showCompass={false} />
                    <MapControlDeck
                        basemap={style}
                        onBasemapChange={changeBasemap}
                        layerVisibility={layerVisibility}
                        onLayerVisibilityChange={changeLayerVisibility}
                    />
                    {!mapReady && <MapLoadingState error={basemapError} />}
                    {mapReady && mapNotice && <MapNotice {...mapNotice} />}
                    {layerVisibility.segments && (
                        <Source id="segments" type="geojson" data={segmentGeoJSON}>
                            <Layer
                                id="segments-line"
                                type="line"
                                paint={{
                                    "line-color": [
                                        "case",
                                        ["==", ["get", "total_emission_g_h"], null], SEGMENT_COLORS.noData,
                                        ["step", ["get", "total_emission_g_h"], SEGMENT_COLORS.low, 1000, SEGMENT_COLORS.medium, 5000, SEGMENT_COLORS.high, 20000, SEGMENT_COLORS.critical],
                                    ],
                                    "line-width": ["case", ["==", ["get", "segment_id"], hoveredSegmentId], 7, 4],
                                    "line-opacity": ["case", ["==", ["get", "segment_id"], hoveredSegmentId], 0.95, 0.8],
                                }}
                            />
                        </Source>
                    )}
                    {layerVisibility.cameras && (
                        <Source id="camera-source" type="geojson" data={cameraGeoJSON}>
                            <Layer
                                id="camera-selected-ring"
                                type="circle"
                                filter={["==", ["get", "camera_id"], selectedCamera?.properties.camera_id ?? ""]}
                                paint={{
                                    "circle-color": "#38bdf8",
                                    "circle-radius": ["step", ["get", "tier"], 18, 1, 19, 2, 21, 3, 23],
                                    "circle-opacity": 0.35,
                                }}
                            />
                            <Layer
                                id="camera-points"
                                type="circle"
                                paint={{
                                    "circle-color": ["step", ["get", "tier"], CAMERA_TIER_COLORS.unavailable, 1, CAMERA_TIER_COLORS.low, 2, CAMERA_TIER_COLORS.medium, 3, CAMERA_TIER_COLORS.high],
                                    "circle-radius": ["step", ["get", "tier"], 12, 1, 13, 2, 15, 3, 17],
                                    "circle-stroke-color": "#ffffff",
                                    "circle-stroke-width": 2.5,
                                    "circle-opacity": ["step", ["get", "freshness"], 1, 1, 0.85, 2, 0.5, 3, 0.75],
                                }}
                            />
                        </Source>
                    )}
                    {hoveredCamera && hoveredPoint && layerVisibility.cameras && (
                        <Popup longitude={hoveredPoint[0]} latitude={hoveredPoint[1]} closeButton={false} closeOnClick={false} offset={12} className="popup-dark">
                            <div className="grid min-w-47.5 grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 px-3 py-2.75 [&>small]:col-span-full [&>small]:text-[10px] [&>small]:leading-4 [&>small]:text-(--muted) [&>strong]:text-[12px]">
                                <strong>{hoveredCamera.properties.name}</strong>
                                <span className="flex items-center gap-1.5 text-[10px] font-bold text-(--brand-strong) uppercase">
                                    <i className="h-1.5 w-1.5 rounded-full bg-(--green) shadow-[0_0_0_3px_rgba(34,197,94,0.12)]" /> Live
                                </span>
                                {(() => {
                                    const co2 = emissionMap.get(hoveredCamera.properties.camera_id)?.total_co2_g_per_min ?? null;
                                    return <small>CO₂: {co2 == null ? "N/A" : `${fmtIntId(co2)} g/min`}</small>;
                                })()}
                                <small>Klik untuk melihat detail &amp; video</small>
                            </div>
                        </Popup>
                    )}
                    <MapLegend
                        cameras={cameras}
                        onCameraSelect={(cameraId) => {
                            const camera = cameras.find((item) => item.properties.camera_id === cameraId);
                            if (!camera) return;
                            setSelectedCamera(camera);
                            setSelectedSegmentId(null);
                            setHoveredCamera(null);
                            setHoveredPoint(null);
                            setHoveredSegmentId(null);
                            mapRef.current?.flyTo({
                                center: camera.geometry.coordinates as [number, number],
                                zoom: 16,
                                duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800,
                            });
                        }}
                        segmentBuckets={SEGMENT_BUCKET_COLORS}
                        layerVisibility={layerVisibility}
                    />
                    {hoveredSegmentId && (
                        <div className="absolute right-3 bottom-3 z-18 flex min-w-47.5 flex-col gap-1 rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.94)] px-3 py-2.5 text-[10px] text-(--secondary) shadow-(--shadow-float) backdrop-blur-[10px]">
                            <span className="text-[9px] font-bold tracking-widest text-(--selection) uppercase">Segmen jalan</span>
                            <strong className="text-[12px] text-(--text)">{segments.find((segment) => segment.properties.segment_id === hoveredSegmentId)?.properties.name ?? hoveredSegmentId}</strong>
                        </div>
                    )}
                </Map>
            </div>
            {selectedCamera
                ? <SidePanel camera={selectedCamera} historical={null} estimate={null} onClose={() => setSelectedCamera(null)} />
                : selectedSegmentId
                    ? <SegmentPanel segmentId={selectedSegmentId} onClose={() => setSelectedSegmentId(null)} />
                    : null}
        </div>
    );
}

function MapLoadingState({ error }: { error: string | null }) {
    return (
        <div className="pointer-events-none absolute inset-0 z-15 grid place-items-center overflow-hidden bg-(--surface-sunken)" role={error ? "alert" : "status"} aria-live="polite">
            <div className="map-loading-grid absolute inset-0 opacity-55" aria-hidden="true" />
            <div className="relative flex max-w-75 flex-col items-center gap-2 rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.94)] px-5 py-4 text-center shadow-(--shadow-float) backdrop-blur-[10px]">
                {error
                    ? <TriangleAlert className="h-5 w-5 text-(--danger)" aria-hidden="true" />
                    : <LoaderCircle className="h-5 w-5 animate-spin text-(--selection) motion-reduce:animate-none" aria-hidden="true" />}
                <strong className="font-(family-name:--font-display) text-[14px] font-semibold">{error ? "Basemap tidak dapat dimuat" : "Menyiapkan peta"}</strong>
                <span className="text-[11px] leading-4 text-(--muted)">{error ?? "Memuat jalan, bangunan, dan referensi spasial…"}</span>
            </div>
        </div>
    );
}

function MapNotice({ tone, title, detail }: { tone: "info" | "loading" | "warning" | "error"; title: string; detail?: string }) {
    const Icon = tone === "loading" ? LoaderCircle : tone === "error" || tone === "warning" ? TriangleAlert : MapPinned;
    const toneClass = tone === "error" ? "text-(--danger)" : tone === "warning" ? "text-(--accent)" : "text-(--selection)";
    return (
        <div className="absolute top-15.5 left-3 z-18 flex max-w-85 items-start gap-2 rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.94)] px-3 py-2.5 text-[11px] shadow-(--shadow-float) backdrop-blur-[10px] max-[760px]:right-14.5 max-[760px]:left-2 max-[760px]:max-w-none" role={tone === "error" ? "alert" : "status"} aria-live="polite">
            <Icon className={`mt-px h-4 w-4 flex-[0_0_16px] ${toneClass} ${tone === "loading" ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
            <span className="min-w-0"><strong className="block font-semibold text-(--text)">{title}</strong>{detail && <span className="mt-0.5 block truncate text-[10px] text-(--muted)" title={detail}>{detail}</span>}</span>
        </div>
    );
}
