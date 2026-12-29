"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/context/LanguageContext";
import { useCameraSourceOffline } from "@/hooks/useCameraSourceOffline";
import { useHlsFallback } from "@/hooks/useHlsFallback";
import { useHlsLiveStream } from "@/hooks/useHlsLiveStream";
import { useMjpegStream } from "@/hooks/useMjpegStream";
import { formatTimeWib } from "@/i18n/format";
import {
  resolveLiveVideoMode,
  type LiveFrameReading,
} from "@/utils/liveOverlay";
import type { HlsFallbackReason } from "@/utils/liveRecovery";
import VideoHudControls from "./VideoHudControls";

function resolveOfflineMeta(
  unavailable: boolean,
  hasFrame: boolean,
  t: (key: string) => string,
): string {
  if (unavailable) {
    return t("stream.unavailableMeta");
  }
  if (hasFrame) {
    return t("stream.offlineMeta");
  }
  return t("stream.offlineNoImageMeta");
}

function VideoFeed({
  cameraId,
  unavailable = false,
  onFrameReading,
}: {
  cameraId: string | null;
  unavailable?: boolean;
  onFrameReading?: (reading: LiveFrameReading | null) => void;
}) {
  const { t, lang } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const mjpegCanvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);

  const [expanded, setExpanded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showRoi, setShowRoi] = useState(true);
  const [everHadFrame, setEverHadFrame] = useState(false);

  const configuredMode = resolveLiveVideoMode(
    process.env.NEXT_PUBLIC_LIVE_VIDEO_MODE,
  );
  const { fallbackActive, fallBack } = useHlsFallback({
    cameraId,
    paused,
    unavailable,
  });
  const hlsEnabled = configuredMode === "hls" && !fallbackActive;

  const handleFallbackToMjpeg = useCallback(
    (reason: HlsFallbackReason) => {
      fallBack(reason);
      onFrameReading?.(null);
    },
    [fallBack, onFrameReading],
  );

  const vehicleLabels = useMemo(
    () => ({
      car: t("veh.car"),
      motorcycle: t("veh.motorcycle"),
      bus: t("veh.bus"),
      truck: t("veh.truck"),
    }),
    [t],
  );

  const hlsStream = useHlsLiveStream({
    cameraId,
    videoRef,
    overlayCanvasRef,
    enabled: hlsEnabled,
    paused,
    unavailable,
    showBoxes,
    showRoi,
    labels: vehicleLabels,
    onFrameReading,
    onFallbackToMjpeg: handleFallbackToMjpeg,
  });

  const mjpegStream = useMjpegStream({
    cameraId,
    canvasRef: mjpegCanvasRef,
    enabled: !hlsEnabled,
    paused,
    unavailable,
  });

  const stream = hlsEnabled ? hlsStream : mjpegStream;
  const { gap, delaySeconds, hasFrame, frameAt } = stream;
  if (hasFrame && !everHadFrame) {
    setEverHadFrame(true);
  }
  // The players keep retrying underneath, so video returns with the source.
  const sourceOffline = useCameraSourceOffline(
    cameraId,
    !unavailable && !paused && stream.effectiveStatus !== "streaming",
  );
  const effectiveStatus = sourceOffline ? "error" : stream.effectiveStatus;

  // Promote the same player to the top layer; keep one connection and decoder.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    dialog.close();
    if (expanded) {
      const overflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      dialog.showModal();
      return () => {
        document.body.style.overflow = overflow;
        dialog.close();
      };
    }
    // Not show(): that would move focus into the feed on page load.
    dialog.open = true;
  }, [expanded]);

  const close = () => {
    setExpanded(false);
    requestAnimationFrame(() => expandRef.current?.focus());
  };
  const frameTime = frameAt != null ? formatTimeWib(frameAt, lang, true) : null;
  const showOffline = !paused && effectiveStatus === "error";
  const showLoading =
    !paused && !unavailable && !hasFrame && effectiveStatus !== "error";

  return (
    <div className="relative aspect-video w-full border-b bg-black">
      <dialog
        ref={dialogRef}
        aria-label={t("feed.aria")}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClick={(event) => {
          if (expanded && event.target === event.currentTarget) {
            close();
          }
        }}
        className={cn(
          "m-0 size-full max-h-none max-w-none border-0 bg-black p-0 text-white",
          expanded ? "fixed inset-0" : "absolute inset-0",
        )}
      >
        <div className="relative size-full">
          {hlsEnabled ? (
            <>
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                aria-label={t("feed.alt")}
                className={cn(
                  "size-full object-contain",
                  (paused || showOffline) && "opacity-40",
                )}
              />
              <canvas
                ref={overlayCanvasRef}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-0 size-full",
                  (paused || showOffline) && "opacity-40",
                )}
              />
            </>
          ) : (
            <canvas
              ref={mjpegCanvasRef}
              aria-label={t("feed.alt")}
              role="img"
              className={cn(
                "size-full object-contain",
                (paused || showOffline) && "opacity-40",
              )}
            />
          )}
          {/* Fades over the video: hiding the video itself can block autoplay. */}
          <div
            aria-hidden="true"
            data-revealed={everHadFrame}
            className="pointer-events-none absolute inset-0 bg-black transition-opacity duration-200 ease-out data-[revealed=true]:opacity-0"
          />
          <div
            className={cn(
              "absolute inset-0",
              expanded && "px-safe pt-safe pb-safe",
            )}
          >
            <div className="relative size-full">
              <VideoHudControls
                status={effectiveStatus}
                gap={gap}
                delaySeconds={delaySeconds}
                showOverlayToggles={hlsEnabled}
                showBoxes={showBoxes}
                showRoi={showRoi}
                paused={paused}
                expanded={expanded}
                expandRef={expandRef}
                onToggleBoxes={() => setShowBoxes((value) => !value)}
                onToggleRoi={() => setShowRoi((value) => !value)}
                onTogglePause={() => setPaused((value) => !value)}
                onExpand={() => setExpanded(true)}
                onClose={close}
              />
              {frameTime ? (
                <span className="absolute bottom-3 left-3 rounded-md bg-black/70 px-2 py-1 font-mono text-xs">
                  {t("feed.imageTime", { t: frameTime })}
                </span>
              ) : null}
              {showLoading ? (
                <div
                  role="status"
                  className="absolute inset-0 grid place-content-center justify-items-center gap-1 p-6 text-center"
                >
                  <strong className="font-heading text-base font-medium">
                    {t("stream.loading")}
                  </strong>
                </div>
              ) : null}
              {showOffline ? (
                <div
                  role="alert"
                  className="absolute inset-0 grid place-content-center justify-items-center gap-1 p-6 text-center"
                >
                  <strong className="font-heading text-base font-medium">
                    {t(
                      sourceOffline ? "stream.sourceOffline" : "stream.offline",
                    )}
                  </strong>
                  <span className="text-caption text-white/80">
                    {sourceOffline
                      ? t("stream.sourceOfflineMeta")
                      : resolveOfflineMeta(unavailable, hasFrame, t)}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}

export default memo(VideoFeed);
