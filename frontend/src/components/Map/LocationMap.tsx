"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import Map, { Layer, Source, type MapRef } from "react-map-gl/maplibre";
import maplibregl from "maplibre-gl";
import useCameras from "@/hooks/useCameras";
import useSegments from "@/hooks/useSegments";
import { useTheme } from "@/context/ThemeContext";
import { useLanguage } from "@/context/LanguageContext";
import { Panel } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import { resolveBasemapStyle } from "@/utils/basemap";

const FALLBACK_VIEW = { longitude: 110.3923, latitude: -7.7995, zoom: 16 };
const ATTRIBUTION_CONTROL = { compact: true } as const;
const SEGMENT_LAYOUT = {
  "line-cap": "round",
  "line-join": "round",
} as const;
const LIGHT_PALETTE = { road: "#ff5229", camera: "#09090b", halo: "#fbfbf8" };
const DARK_PALETTE = { road: "#ff5229", camera: "#fafaf4", halo: "#101013" };

function LocationMap() {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const {
    cameras,
    loading: camerasLoading,
    error: camerasError,
  } = useCameras();
  const {
    segments,
    loading: segmentsLoading,
    error: segmentsError,
  } = useSegments();
  const mapRef = useRef<MapRef>(null);
  const centeredRef = useRef<string | null>(null);
  const mapReadyRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [basemapFallback, setBasemapFallback] = useState(false);
  const [basemapError, setBasemapError] = useState(false);

  const mapStyleUrl = resolveBasemapStyle(theme, basemapFallback);
  const palette = theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const segmentPaint = useMemo(
    () => ({
      "line-color": palette.road,
      "line-width": 6,
      "line-opacity": 0.95,
    }),
    [palette.road],
  );
  const cameraPaint = useMemo(
    () => ({
      "circle-color": palette.camera,
      "circle-radius": 8,
      "circle-stroke-color": palette.halo,
      "circle-stroke-width": 3,
    }),
    [palette.camera, palette.halo],
  );

  const cameraGeoJSON = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: cameras.map((camera) => ({
        type: "Feature" as const,
        geometry: camera.geometry,
        properties: { camera_id: camera.properties.camera_id },
      })),
    }),
    [cameras],
  );

  const segmentGeoJSON = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: segments,
    }),
    [segments],
  );

  useEffect(() => {
    if (!mapReady) {
      return;
    }
    const primary = cameras[0];
    const coordinates = primary?.geometry?.coordinates;
    if (!coordinates) {
      return;
    }
    if (centeredRef.current === primary.properties.camera_id) {
      return;
    }
    centeredRef.current = primary.properties.camera_id;
    mapRef.current?.flyTo({
      center: coordinates,
      zoom: 16,
      duration: 0,
    });
  }, [mapReady, cameras]);

  const dataSettled = !camerasLoading && !segmentsLoading;
  const noData = dataSettled && cameras.length === 0 && segments.length === 0;
  const dataError = noData && Boolean(camerasError || segmentsError);
  let notice: { title: string; meta?: string; error: boolean } | null = null;
  if (basemapError) {
    notice = { title: t("map.error"), meta: t("map.errorMeta"), error: true };
  } else if (!mapReady) {
    notice = { title: t("map.loading"), error: false };
  } else if (dataError) {
    notice = {
      title: t("map.dataError"),
      meta: t("map.dataErrorMeta"),
      error: true,
    };
  } else if (noData) {
    notice = { title: t("map.empty"), meta: t("map.emptyMeta"), error: false };
  }

  return (
    <Panel title={t("map.title")} className="order-last flex-1 @5xl:order-none">
      <div className="relative min-h-60 flex-1 overflow-hidden rounded-xl border bg-surface">
        {/* react-map-gl pins inline position:relative; height:100%, which collapses
            to 0px inside a min-height-only flex box on mobile unless wrapped in an
            absolutely positioned box with a definite inset height. */}
        <div
          className={cn(
            "absolute inset-0 transition-opacity duration-200 ease-out",
            !mapReady && "opacity-0",
          )}
        >
          <Map
            ref={mapRef}
            mapLib={maplibregl}
            mapStyle={mapStyleUrl}
            cooperativeGestures
            attributionControl={ATTRIBUTION_CONTROL}
            initialViewState={FALLBACK_VIEW}
            onLoad={() => {
              mapReadyRef.current = true;
              setMapReady(true);
              setBasemapError(false);
            }}
            onError={() => {
              if (mapReadyRef.current) {
                return;
              }
              if (!basemapFallback) {
                setBasemapFallback(true);
              } else {
                setBasemapError(true);
              }
            }}
          >
            {segments.length > 0 && (
              <Source
                id="location-segments"
                type="geojson"
                data={segmentGeoJSON}
              >
                <Layer
                  id="location-segment"
                  type="line"
                  layout={SEGMENT_LAYOUT}
                  paint={segmentPaint}
                />
              </Source>
            )}
            {cameras.length > 0 && (
              <Source id="location-camera" type="geojson" data={cameraGeoJSON}>
                <Layer
                  id="location-camera-dot"
                  type="circle"
                  paint={cameraPaint}
                />
              </Source>
            )}
          </Map>
        </div>
        {notice ? (
          <div
            role={notice.error ? "alert" : "status"}
            className="absolute inset-0 z-10 grid place-content-center gap-1 bg-surface p-6 text-center"
          >
            <strong className="font-heading font-medium">{notice.title}</strong>
            {notice.meta ? (
              <span className="text-caption text-muted-foreground">
                {notice.meta}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

export default memo(LocationMap);
