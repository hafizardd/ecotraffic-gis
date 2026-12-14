"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import VideoFeed from "@/components/Panel/VideoFeed";
import VehicleCount from "@/components/Panel/VehicleCount";
import EmissionStats from "@/components/Panel/EmissionStats";
import EmissionChart from "@/components/Panel/EmissionChart";
import { emissionReading, finiteNumber, vehicleCounts } from "@/components/Panel/emissionReading";
import Skeleton from "@/components/ui/Skeleton";
import useCameras from "@/hooks/useCameras";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { fetchLatestSegmentEmissions } from "@/services/api";
import { EMPTY_VALUE, formatG, formatKg, formatLocalizedNumber } from "@/i18n/format";
import type { RealtimeSegmentEmission } from "@/types";

const LocationMap = dynamic(() => import("@/components/Map/LocationMap"), {
    ssr: false,
    loading: () => (
        <section className="card map-card" aria-hidden="true">
            <div className="card-body map-body">
                <Skeleton height={210} radius={0} />
            </div>
        </section>
    ),
});

function sumFinite(values: unknown[]): number | null {
    const numbers = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : null;
}

export default function LiveMonitorPage() {
    const { t, lang } = useLanguage();
    const { cameras, loading: camerasLoading, error: camerasError } = useCameras();
    const { emissionMap, segmentEmissionMap, connectionStatus } = useEmissionsContext();
    const [latestSegment, setLatestSegment] = useState<RealtimeSegmentEmission | null>(null);

    const cameraId = cameras[0]?.properties.camera_id ?? [...emissionMap.keys()][0] ?? null;
    const liveEmission = cameraId ? emissionMap.get(cameraId) ?? null : null;
    const cameraUnavailable = Boolean(camerasError && !cameraId);

    useEffect(() => {
        let active = true;
        fetchLatestSegmentEmissions({ source_mode: "CSV_AND_LIVE" })
            .then((response) => { if (active) setLatestSegment(response.segments[0] ?? null); })
            .catch(() => { /* the live segment update is the primary source */ });
        return () => { active = false; };
    }, []);

    const liveSegment = useMemo(() => [...segmentEmissionMap.values()][0] ?? null, [segmentEmissionMap]);
    const flowSource = liveSegment?.volume_per_hour ? liveSegment : latestSegment;
    const flowRate = flowSource?.volume_per_hour
        ? sumFinite(Object.values(flowSource.volume_per_hour as Record<string, unknown>))
        : null;

    const reading = liveEmission ? emissionReading(liveEmission) : null;
    const co2G = reading ? finiteNumber(reading["total_co2_g_per_min"]) : null;
    const co2Kg = reading ? finiteNumber(reading["total_co2_kg_per_hr"]) : null;
    const co2 = co2Kg != null
        ? { value: formatKg(co2Kg, lang), unit: t("unit.kgH") }
        : co2G != null
            ? { value: formatG(co2G, lang), unit: t("unit.gmin") }
            : { value: EMPTY_VALUE, unit: "" };

    const counts = vehicleCounts(liveEmission);
    const onScreen = counts ? sumFinite([counts.car, counts.motorcycle, counts.bus, counts.truck]) : null;
    const frameLatency = finiteNumber(liveEmission?.frame_acquisition_latency_s);
    const cycleDuration = finiteNumber(liveEmission?.cycle_duration_s);
    const latencyValue = frameLatency ?? cycleDuration;
    const latencyLabel = frameLatency == null && cycleDuration != null ? t("metric.cycle") : t("metric.latency");

    const metrics = [
        { key: "flow", label: t("metric.flow"), value: flowRate == null ? EMPTY_VALUE : formatLocalizedNumber(flowRate, lang, 0), unit: flowRate == null ? "" : t("unit.vehH") },
        { key: "co2", label: t("metric.co2"), value: co2.value, unit: co2.unit },
        { key: "vehicles", label: t("metric.vehicles"), value: onScreen == null ? EMPTY_VALUE : formatLocalizedNumber(onScreen, lang, 1), unit: onScreen == null ? "" : t("unit.obj") },
        { key: "latency", label: latencyLabel, value: latencyValue == null ? EMPTY_VALUE : formatLocalizedNumber(latencyValue, lang, 1), unit: latencyValue == null ? "" : t("unit.sec") },
    ];

    return (
        <div className="live-scroll">
            <div className="page-intro">
                <div className="title-block">
                    <span className="eyebrow">{t("view.live.eyebrow")}</span>
                    <h1>{t("view.live.title")}</h1>
                    <p className="page-meta">{t("view.live.meta")}</p>
                </div>
            </div>

            <div className="live-grid">
                <div className="live-main">
                    <article className="card feed-card" aria-label={t("feed.aria")}>
                        <VideoFeed cameraId={cameraId} unavailable={cameraUnavailable} />
                        <div className="feed-summary" role="group" aria-label={t("metrics.aria")}>
                            {metrics.map((metric) => (
                                <div key={metric.key} className="fs-cell">
                                    <div className="fs-label">{metric.label}</div>
                                    <div className="fs-value">
                                        <span className="num">{metric.value}</span>
                                        {metric.unit && <small>{metric.unit}</small>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </article>

                    <LocationMap />
                </div>

                <div className="live-rail">
                    <VehicleCount
                        emission={liveEmission}
                        unavailable={Boolean(cameraUnavailable || (connectionStatus === "disconnected" && !liveEmission && !camerasLoading))}
                    />
                    <EmissionStats cameraId={cameraId} />
                    <EmissionChart cameraId={cameraId} liveEmission={liveEmission} unavailable={cameraUnavailable} />
                </div>
            </div>
        </div>
    );
}
