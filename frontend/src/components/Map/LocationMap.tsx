"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Map, { Layer, Source, type MapRef } from "react-map-gl/maplibre";
import maplibregl from "maplibre-gl";
import { TriangleAlert } from "lucide-react";
import useCameras from "@/hooks/useCameras";
import useSegments from "@/hooks/useSegments";
import { useTheme } from "@/context/ThemeContext";
import { useLanguage } from "@/context/LanguageContext";
import { resolveBasemapStyle } from "@/utils/basemap";
import { LOCATION_LINE } from "@/constants/location";

const FALLBACK_VIEW = { longitude: 110.3923, latitude: -7.7995, zoom: 16 };

export default function LocationMap() {
    const { t } = useLanguage();
    const { theme } = useTheme();
    const { cameras, loading: camerasLoading, error: camerasError } = useCameras();
    const { segments, loading: segmentsLoading, error: segmentsError } = useSegments();
    const mapRef = useRef<MapRef>(null);
    const centeredRef = useRef<string | null>(null);
    const mapReadyRef = useRef(false);
    const [mapReady, setMapReady] = useState(false);
    const [basemapFallback, setBasemapFallback] = useState(false);
    const [basemapError, setBasemapError] = useState(false);

    const mapStyleUrl = resolveBasemapStyle(theme, basemapFallback);
    const palette = theme === "light"
        ? { brand: "#0f7a44", casing: "#bdb5a3", surface: "#fffdf9" }
        : { brand: "#22c55e", casing: "#3a606b", surface: "#122b35" };

    const cameraGeoJSON = useMemo(() => ({
        type: "FeatureCollection" as const,
        features: cameras.map((camera) => ({
            type: "Feature" as const,
            geometry: camera.geometry,
            properties: { camera_id: camera.properties.camera_id },
        })),
    }), [cameras]);

    const segmentGeoJSON = useMemo(() => ({
        type: "FeatureCollection" as const,
        features: segments,
    }), [segments]);

    useEffect(() => {
        if (!mapReady) return;
        const primary = cameras[0];
        const coordinates = primary?.geometry?.coordinates;
        if (!coordinates) return;
        if (centeredRef.current === primary.properties.camera_id) return;
        centeredRef.current = primary.properties.camera_id;
        mapRef.current?.flyTo({ center: coordinates as [number, number], zoom: 16, duration: 0 });
    }, [mapReady, cameras]);

    const dataSettled = !camerasLoading && !segmentsLoading;
    const noData = dataSettled && cameras.length === 0 && segments.length === 0;
    const dataError = noData && Boolean(camerasError || segmentsError);

    return (
        <section className="card map-card" aria-label={t("map.aria")}>
            <div className="card-head">
                <div className="card-head-main">
                    <span className="card-title">{t("map.title")}</span>
                    <span className="card-meta">{LOCATION_LINE}</span>
                </div>
            </div>
            <div className="card-body map-body">
                <div className="map-figure">
                    <Map
                        ref={mapRef}
                        mapLib={maplibregl}
                        mapStyle={mapStyleUrl}
                        initialViewState={FALLBACK_VIEW}
                        style={{ width: "100%", height: "100%" }}
                        onLoad={() => { mapReadyRef.current = true; setMapReady(true); setBasemapError(false); }}
                        onError={() => {
                            if (mapReadyRef.current) return;
                            if (!basemapFallback) setBasemapFallback(true);
                            else setBasemapError(true);
                        }}
                    >
                        {segments.length > 0 && (
                            <Source id="location-segments" type="geojson" data={segmentGeoJSON}>
                                <Layer
                                    id="location-segment-casing"
                                    type="line"
                                    layout={{ "line-cap": "round", "line-join": "round" }}
                                    paint={{
                                        "line-color": palette.casing,
                                        "line-width": 8,
                                        "line-opacity": 0.85,
                                    }}
                                />
                                <Layer
                                    id="location-segment"
                                    type="line"
                                    layout={{ "line-cap": "round", "line-join": "round" }}
                                    paint={{
                                        "line-color": palette.brand,
                                        "line-width": 4,
                                        "line-opacity": 0.95,
                                    }}
                                />
                            </Source>
                        )}
                        {cameras.length > 0 && (
                            <Source id="location-camera" type="geojson" data={cameraGeoJSON}>
                                <Layer
                                    id="location-camera-ring"
                                    type="circle"
                                    paint={{ "circle-color": palette.brand, "circle-radius": 14, "circle-opacity": 0.18 }}
                                />
                                <Layer
                                    id="location-camera-dot"
                                    type="circle"
                                    paint={{
                                        "circle-color": palette.brand,
                                        "circle-radius": 5,
                                        "circle-stroke-color": palette.surface,
                                        "circle-stroke-width": 2,
                                    }}
                                />
                            </Source>
                        )}
                    </Map>
                    {basemapError ? (
                        <div className="map-overlay map-overlay--error" role="alert">
                            <TriangleAlert aria-hidden="true" />
                            <strong>{t("map.error")}</strong>
                            <span>{t("map.errorMeta")}</span>
                        </div>
                    ) : !mapReady ? (
                        <div className="map-overlay" role="status">
                            <span className="stream-spinner" aria-hidden="true" />
                            <strong>{t("map.loading")}</strong>
                            <span>{t("map.loadingMeta")}</span>
                        </div>
                    ) : dataError ? (
                        <div className="map-overlay map-overlay--error" role="alert">
                            <TriangleAlert aria-hidden="true" />
                            <strong>{t("map.dataError")}</strong>
                            <span>{t("map.dataErrorMeta")}</span>
                        </div>
                    ) : noData ? (
                        <div className="map-overlay" role="status">
                            <strong>{t("map.empty")}</strong>
                            <span>{t("map.emptyMeta")}</span>
                        </div>
                    ) : null}
                </div>
            </div>
        </section>
    );
}
