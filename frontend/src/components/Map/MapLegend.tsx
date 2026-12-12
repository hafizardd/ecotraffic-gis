"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Info } from "lucide-react";
import { CAMERA_TIER_COLORS, type MapLayerKey } from "@/constants/mapColors";
import type { CameraFeature } from "@/types";

interface MapLegendProps {
    cameras: CameraFeature[];
    onCameraSelect: (cameraId: string) => void;
    segmentBuckets: { color: string; label: string }[];
    layerVisibility: Record<MapLayerKey, boolean>;
}

export default function MapLegend({ cameras, onCameraSelect, segmentBuckets, layerVisibility }: MapLegendProps) {
    const [open, setOpen] = useState(false);

    return (
        <aside className={`absolute bottom-3 left-3 z-19 flex max-h-[calc(100%-156px)] flex-col overflow-hidden rounded-md border border-(--contour-strong) bg-[rgba(11,32,41,0.94)] text-[11px] text-(--text) shadow-(--shadow-float) backdrop-blur-[10px] max-[760px]:bottom-2 max-[760px]:left-2 max-[760px]:max-h-[48vh] ${open ? "w-62 max-[760px]:right-2 max-[760px]:w-auto" : "w-auto max-w-55"}`} aria-label="Legenda peta">
            <button type="button" className="flex min-h-10 w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 text-left text-[11px] font-semibold text-(--text) transition-colors hover:bg-(--surface) max-[760px]:min-h-11 [&>svg]:h-4 [&>svg]:w-4 [&>svg]:flex-[0_0_16px] [&>span]:flex-1" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="map-legend-content">
                <Info className="text-(--selection)" aria-hidden="true" />
                <span>Legenda · Live CCTV</span>
                {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            </button>
            {open && (
                <div id="map-legend-content" className="flex flex-col gap-3 overflow-y-auto border-t border-(--border) px-3 pt-2 pb-3 [&_h3]:my-[5px_0_7px] [&_h3]:text-[10px] [&_h3]:font-bold [&_h3]:tracking-widest [&_h3]:text-(--muted) [&_h3]:uppercase">
                    {layerVisibility.segments && <section>
                        <h3>Emisi segmen (g/jam)</h3>
                        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 [&_li]:flex [&_li]:items-center [&_li]:gap-2 [&_li]:text-[11px] [&_li]:text-(--secondary) [&_i]:h-2.5 [&_i]:w-2.5 [&_i]:flex-[0_0_10px] [&_i]:rounded-(--radius-badge)">{segmentBuckets.map((bucket) => <li key={bucket.label}><i style={{ background: bucket.color }} />{bucket.label}</li>)}</ul>
                    </section>}
                    {layerVisibility.cameras && <>
                        <section>
                            <h3>CCTV Live: emisi CO₂ (g/min)</h3>
                            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 [&_li]:flex [&_li]:items-center [&_li]:gap-2 [&_li]:text-[11px] [&_li]:text-(--secondary) [&_i]:h-2.5 [&_i]:w-2.5 [&_i]:flex-[0_0_10px] [&_i]:rounded-(--radius-badge)">
                                <li><i style={{ background: CAMERA_TIER_COLORS.low }} />&lt; 500</li>
                                <li><i style={{ background: CAMERA_TIER_COLORS.medium }} />500–1.500</li>
                                <li><i style={{ background: CAMERA_TIER_COLORS.high }} />&gt; 1.500</li>
                                <li><i style={{ background: CAMERA_TIER_COLORS.unavailable }} />Tanpa data</li>
                            </ul>
                        </section>
                        <section>
                            <h3>Kamera aktif ({cameras.length})</h3>
                            <ul className="mt-1 mb-1 list-disc space-y-1 pl-4 text-[11px] leading-4 text-(--secondary)">
                                {cameras.map((camera) => (
                                    <li key={camera.properties.camera_id}>
                                        <button
                                            type="button"
                                            onClick={(event) => { event.stopPropagation(); onCameraSelect(camera.properties.camera_id); }}
                                            className="min-h-8 cursor-pointer text-left text-(--selection) underline underline-offset-4 hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2"
                                            aria-label={`Lihat lokasi dan video ${camera.properties.name}`}
                                        >
                                            {camera.properties.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-1 mb-0 text-[10px] leading-4 text-(--muted)">Klik nama kamera untuk fokus ke titik dan membuka panel video tracking.</p>
                        </section>
                    </>}
                </div>
            )}
        </aside>
    );
}
