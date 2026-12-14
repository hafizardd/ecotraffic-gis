"use client";

import { useState } from "react";
import { MapPin, X } from "lucide-react";
import { CameraFeature } from "@/types";
import VideoFeed, { type StreamStatus } from "./VideoFeed";
import EmissionStats from "./EmissionStats";
import VehicleCount from "./VehicleCount";
import { useEmissionsContext } from "@/context/EmissionsContext";
import EmissionChart from "./EmissionChart";
import SectionTitle from "@/components/ui/SectionTitle";
import { PANEL_CLASS, PANEL_CLOSE_CLASS, PANEL_CONTENT_CLASS, PANEL_HEADER_CLASS, PANEL_ICON_CLASS, PANEL_SECTION_CLASS, PANEL_TITLE_CLASS, SEGMENT_STATE_CLASS } from "@/styles/tailwind";

interface SidePanelProps {
    camera: CameraFeature | null;
    onClose: () => void;
}

export default function SidePanel({ camera, onClose }: SidePanelProps) {
    const { emissionMap } = useEmissionsContext();
    const [trackingStatus, setTrackingStatus] = useState<StreamStatus>("loading");
    const liveEmission = camera
        ? emissionMap.get(camera.properties.camera_id) ?? null
        : null;

    if (!camera) return null;

    const isTrackingSource = camera.properties.data_source === "LIVE";

    return (
        <aside className={PANEL_CLASS} aria-label={`Detail CCTV ${camera.properties.name}`}>
            <div className={PANEL_HEADER_CLASS}>
                <div className={PANEL_ICON_CLASS}><MapPin aria-hidden="true" /></div>
                <div className={PANEL_TITLE_CLASS}><span>CCTV terpilih</span><h2>{camera.properties.name}</h2></div>
                {isTrackingSource && <div className={`hidden items-center gap-1.5 pr-1 text-[9px] font-bold tracking-[0.08em] uppercase min-[980px]:flex ${trackingStatus === "error" ? "text-[#fca5a5]" : "text-(--brand-strong)"}`} role="status">
                    <i className={`h-1.5 w-1.5 rounded-full ${trackingStatus === "streaming" ? "bg-(--green)" : "bg-amber-400"}`} /> {{error: "Terputus", loading: "Menghubungkan", delayed: "Video tertunda", streaming: "Visual live"}[trackingStatus]}
                </div>}
                <button
                    onClick={onClose}
                    className={PANEL_CLOSE_CLASS}
                    aria-label="Tutup panel monitoring"
                >
                    <X aria-hidden="true" />
                </button>
            </div>

            <div className={PANEL_CONTENT_CLASS}>
                {isTrackingSource && <section className={PANEL_SECTION_CLASS}>
                    <SectionTitle title="Pelacakan visual" meta="Deteksi dan tracking kendaraan real-time" />
                    <VideoFeed key={camera.properties.camera_id} cameraId={camera.properties.camera_id} onStatusChange={setTrackingStatus} />
                </section>}
                {liveEmission ? (
                    <>
                        <section className={PANEL_SECTION_CLASS}>
                            <SectionTitle title="Emisi saat ini" meta="Nilai dalam g/min" />
                            <EmissionStats cameraId={camera.properties.camera_id} />
                        </section>
                        <section className={PANEL_SECTION_CLASS}>
                            <SectionTitle title="Deteksi kendaraan" meta="Hitungan kendaraan terkini" />
                            <VehicleCount emission={liveEmission} />
                        </section>
                        <section className={`${PANEL_SECTION_CLASS} border-b-0`}>
                            <SectionTitle title="Tren emisi" meta="Monitoring emisi real-time" />
                            <EmissionChart cameraId={camera.properties.camera_id} liveEmission={liveEmission} />
                        </section>
                    </>
                ) : (
                    <div className={SEGMENT_STATE_CLASS} role="status">
                        <strong>Belum ada data</strong>
                        <span>Kamera ini belum mengirim pembacaan emisi.</span>
                    </div>
                )}
            </div>
        </aside>
    );
}
