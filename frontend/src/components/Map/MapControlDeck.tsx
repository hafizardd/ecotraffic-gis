"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Layers3, Moon, Sun } from "lucide-react";

import {
    LAYER_LABELS,
    type MapLayerKey,
} from "@/constants/mapColors";
import type { BasemapStyle } from "@/utils/basemap";

interface MapControlDeckProps {
    basemap: BasemapStyle;
    onBasemapChange: (style: BasemapStyle) => void;
    layerVisibility: Record<MapLayerKey, boolean>;
    onLayerVisibilityChange: (layer: MapLayerKey, visible: boolean) => void;
}

const LAYER_KEYS = Object.keys(LAYER_LABELS) as MapLayerKey[];

export default function MapControlDeck({
    basemap,
    onBasemapChange,
    layerVisibility,
    onLayerVisibilityChange,
}: MapControlDeckProps) {
    const [layersOpen, setLayersOpen] = useState(false);
    const layerRootRef = useRef<HTMLDivElement>(null);
    const layerTriggerRef = useRef<HTMLButtonElement>(null);
    const layerMenuRef = useRef<HTMLDivElement>(null);
    const activeCount = LAYER_KEYS.filter((key) => layerVisibility[key]).length;
    const isDark = basemap === "dark";

    useEffect(() => {
        if (!layersOpen) return;
        window.requestAnimationFrame(() => layerMenuRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus());
        const close = (event: PointerEvent) => {
            if (!layerRootRef.current?.contains(event.target as Node)) setLayersOpen(false);
        };
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                setLayersOpen(false);
                layerTriggerRef.current?.focus();
            }
        };
        document.addEventListener("pointerdown", close);
        document.addEventListener("keydown", closeOnEscape);
        return () => {
            document.removeEventListener("pointerdown", close);
            document.removeEventListener("keydown", closeOnEscape);
        };
    }, [layersOpen]);

    return (
        <div className="absolute top-3 left-3 z-20 flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.94)] p-1.5 shadow-(--shadow-float) backdrop-blur-[10px] max-[760px]:top-2 max-[760px]:right-2 max-[760px]:left-2 max-[760px]:max-w-none">
            <div className="inline-flex min-h-9 items-center gap-2 rounded-[5px] border border-[rgba(56,189,248,0.32)] bg-(--selection-soft) px-3 text-[11px] font-semibold text-[#8edcff]">
                <span className="h-2 w-2 rounded-full bg-(--green) shadow-[0_0_0_3px_rgba(34,197,94,0.2)]" aria-hidden="true" />
                <span>CCTV Live &amp; Segmen</span>
            </div>

            <span className="h-6 border-l border-(--border)" aria-hidden="true" />

            <button
                type="button"
                className="flex min-h-9 cursor-pointer items-center gap-2 rounded-sm border border-transparent bg-transparent px-2.5 text-[11px] font-semibold text-(--text-muted) transition-colors hover:border-(--border) hover:bg-(--surface) hover:text-(--text) max-[760px]:min-h-11 max-[560px]:w-11 max-[560px]:justify-center max-[560px]:px-0 [&>svg]:h-4 [&>svg]:w-4"
                aria-label={isDark ? "Gunakan basemap jalan terang" : "Gunakan basemap jalan gelap"}
                title={isDark ? "Basemap jalan terang" : "Basemap jalan gelap"}
                onClick={() => onBasemapChange(isDark ? "light" : "dark")}
            >
                {isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
                <span className="max-[560px]:sr-only">{isDark ? "Peta terang" : "Peta gelap"}</span>
            </button>

            <div className="relative" ref={layerRootRef}>
                <button
                    ref={layerTriggerRef}
                    type="button"
                    className="flex min-h-9 cursor-pointer items-center gap-2 rounded-sm border border-transparent bg-transparent px-2.5 text-[11px] font-semibold text-(--text-muted) transition-colors hover:border-(--border) hover:bg-(--surface) hover:text-(--text) max-[760px]:min-h-11 max-[560px]:w-11 max-[560px]:justify-center max-[560px]:px-0 [&>svg]:h-4 [&>svg]:w-4"
                    aria-expanded={layersOpen}
                    aria-controls="map-layer-menu"
                    aria-label={`Atur layer peta, ${activeCount} dari ${LAYER_KEYS.length} aktif`}
                    title="Atur layer peta"
                    onClick={() => setLayersOpen((value) => !value)}
                >
                    <Layers3 aria-hidden="true" />
                    <span className="max-[560px]:sr-only">Layer</span>
                    <span className="rounded-(--radius-badge) bg-(--surface-raised) px-1.5 py-0.5 font-(family-name:--font-data) text-[10px] text-(--secondary) max-[560px]:hidden">{activeCount}/{LAYER_KEYS.length}</span>
                </button>

                {layersOpen && (
                    <div ref={layerMenuRef} id="map-layer-menu" className="absolute top-[calc(100%+10px)] right-0 w-65 rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.97)] p-2 shadow-(--shadow-float) backdrop-blur-[12px] animate-[select-in_0.14s_ease-out] motion-reduce:animate-none" role="group" aria-label="Layer peta">
                        <div className="border-b border-(--border) px-2 pt-1 pb-2">
                            <strong className="block text-[11px] font-semibold">Layer · CCTV Live &amp; Segmen</strong>
                            <span className="mt-0.5 block text-[10px] text-(--muted)">Tampilkan hanya informasi yang dibutuhkan.</span>
                        </div>
                        <div className="grid gap-1 pt-2">
                            {LAYER_KEYS.map((key) => {
                                const checked = layerVisibility[key];
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        role="switch"
                                        aria-checked={checked}
                                        className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-sm border border-transparent bg-transparent px-2 text-left text-[12px] text-(--secondary) transition-colors hover:border-(--border) hover:bg-(--surface) hover:text-(--text)"
                                        onClick={() => onLayerVisibilityChange(key, !checked)}
                                    >
                                        <span className={`grid h-4.5 w-4.5 flex-[0_0_18px] place-items-center rounded-(--radius-badge) border transition-colors [&>svg]:h-3 [&>svg]:w-3 ${checked ? "border-(--selection) bg-(--selection) text-[#06202b]" : "border-(--contour-strong) bg-(--surface-raised) text-transparent"}`} aria-hidden="true"><Check /></span>
                                        <span className="flex-1">{LAYER_LABELS[key]}</span>
                                        <span className={`text-[10px] ${checked ? "text-[#8edcff]" : "text-(--muted)"}`}>{checked ? "Aktif" : "Nonaktif"}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
