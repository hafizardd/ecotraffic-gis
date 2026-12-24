"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import VideoFeed from "@/components/Panel/VideoFeed";
import VehicleCount from "@/components/Panel/VehicleCount";
import EmissionStats from "@/components/Panel/EmissionStats";
import EmissionChart from "@/components/Panel/EmissionChart";
import { finiteNumber } from "@/components/Panel/emissionReading";
import PageHeader from "@/components/Dashboard/PageHeader";
import { Panel } from "@/components/ui/panel";
import useCameras from "@/hooks/useCameras";
import useNow from "@/hooks/useNow";
import {
  useCameraEmissions,
  useSegmentEmissions,
} from "@/hooks/useLiveEmissions";
import { useEmissionsConnection } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { fetchLatestSegmentEmissions } from "@/services/api";
import { formatLocalizedNumber } from "@/i18n/format";
import { isNewerSegment } from "@/utils/emissionAnalytics";

function MapLoading() {
  const { t } = useLanguage();
  return (
    <Panel title={t("map.title")} className="order-last flex-1 @5xl:order-none">
      <div
        role="status"
        className="grid min-h-60 flex-1 place-content-center rounded-xl border bg-surface p-6 text-center text-caption text-muted-foreground"
      >
        {t("map.loading")}
      </div>
    </Panel>
  );
}

const LocationMap = dynamic(() => import("@/components/Map/LocationMap"), {
  ssr: false,
  loading: MapLoading,
});

// Matches the backend's DATA_AGING_THRESHOLD_SECONDS.
const CURRENT_MS = 90000;

function sumFinite(values: unknown[]): number | null {
  const numbers = values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value),
  );
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : null;
}

export default function LiveMonitorPage() {
  const { t, lang } = useLanguage();
  const {
    cameras,
    loading: camerasLoading,
    error: camerasError,
  } = useCameras();
  const cameraEmissions = useCameraEmissions();
  const segmentEmissions = useSegmentEmissions();
  const { connectionStatus } = useEmissionsConnection();
  const now = useNow();

  const {
    data: latestResponse,
    dataUpdatedAt,
    fetchStatus,
    isError,
  } = useQuery({
    queryKey: ["latest-segment-emissions"],
    queryFn: ({ signal }) =>
      fetchLatestSegmentEmissions({ source_mode: "CSV_AND_LIVE" }, signal),
    refetchInterval: connectionStatus === "connected" ? false : 15_000,
  });

  const cameraId =
    cameras[0]?.properties.camera_id ??
    Object.keys(cameraEmissions).at(0) ??
    null;
  const liveEmission = cameraId ? (cameraEmissions[cameraId] ?? null) : null;
  const cameraUnavailable = Boolean(camerasError && !cameraId);
  const liveSegment = Object.values(segmentEmissions).at(0) ?? null;
  const latestSegment = latestResponse?.segments[0] ?? null;
  const liveIsNewer =
    liveSegment?.volume_per_hour &&
    isNewerSegment(liveSegment, latestSegment ?? undefined);
  const flowSource = liveIsNewer ? liveSegment : latestSegment;
  const isRecent = (time: number) => now != null && now - time < CURRENT_MS;
  // The flow carries no time label, so a saved one waits for the server to
  // confirm it is still the latest.
  const flowConfirmed =
    (fetchStatus === "idle" && !isError) ||
    isRecent(dataUpdatedAt) ||
    Boolean(flowSource && isRecent(Date.parse(flowSource.observed_at)));

  const flowRate = useMemo(
    () =>
      flowConfirmed && flowSource?.volume_per_hour
        ? sumFinite(Object.values(flowSource.volume_per_hour))
        : null,
    [flowConfirmed, flowSource],
  );

  // The strip under the feed claims "now", so an old reading shows as missing
  // here. The panels beside it keep the reading, labelled with its time.
  const current =
    liveEmission && isRecent(Date.parse(liveEmission.timestamp))
      ? liveEmission
      : null;
  const frameLatency = finiteNumber(current?.frame_acquisition_latency_s);
  const cycleDuration = finiteNumber(current?.cycle_duration_s);
  const latencyValue = frameLatency ?? cycleDuration;
  const latencyLabel =
    frameLatency == null && cycleDuration != null
      ? t("metric.cycle")
      : t("metric.latency");
  const vehicleUnavailable = Boolean(
    cameraUnavailable ||
    (connectionStatus === "disconnected" && !liveEmission && !camerasLoading),
  );

  return (
    <>
      <PageHeader title={t("nav.live")} />
      <div className="flex flex-col @5xl:grid @5xl:grid-cols-monitor">
        <div className="contents min-w-0 flex-col @5xl:flex @5xl:border-r">
          <VideoFeed cameraId={cameraId} unavailable={cameraUnavailable} />
          <dl
            aria-label={t("metrics.aria")}
            className="grid grid-cols-2-1 items-end border-b bg-background @2xl:grid-cols-3-1"
          >
            <div className="p-4 md:px-6">
              <dt className="text-muted-foreground">{t("metric.flow")}</dt>
              <dd className="mt-1 font-heading text-title whitespace-nowrap @3xl:text-title-lg">
                {formatLocalizedNumber(flowRate, lang, 0)}
                <small className="ml-1.5 font-sans text-sm font-normal tracking-normal text-muted-foreground">
                  {t("unit.vehH")}
                </small>
              </dd>
            </div>
            <div className="h-full content-end border-l p-4 md:px-6">
              <dt className="text-caption text-muted-foreground">
                {latencyLabel}
              </dt>
              <dd className="mt-1 text-base font-medium whitespace-nowrap tabular-nums">
                {formatLocalizedNumber(latencyValue, lang, 1)} {t("unit.sec")}
              </dd>
            </div>
          </dl>
          <LocationMap />
        </div>
        <div className="min-w-0">
          <VehicleCount
            emission={liveEmission}
            unavailable={vehicleUnavailable}
          />
          <EmissionStats
            emission={liveEmission}
            waiting={!liveEmission && connectionStatus !== "disconnected"}
          />
          <EmissionChart
            cameraId={cameraId}
            liveEmission={liveEmission}
            unavailable={cameraUnavailable}
          />
        </div>
      </div>
    </>
  );
}
