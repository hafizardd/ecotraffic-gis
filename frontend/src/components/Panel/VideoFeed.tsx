"use client";

import { memo, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Maximize2, Pause, Play, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useMjpegStream } from "@/hooks/useMjpegStream";
import { formatTimeWib } from "@/i18n/format";
import {
  resolveFeedBadgeLabel,
  resolveFeedLagLabel,
  type StreamStatus,
} from "@/utils/streamStatus";

// The feed is dark in both themes, so its status colours are fixed.
const STATUS_DOT = {
  live: "bg-[#6cd2a7]",
  connecting: "bg-[#fec63a]",
  delayed: "bg-[#fec63a]",
  offline: "bg-[#ff6660]",
  paused: "bg-white/60",
} as const;

type StatusTone = keyof typeof STATUS_DOT;

function resolveTone(paused: boolean, status: StreamStatus): StatusTone {
  if (paused) {
    return "paused";
  }
  if (status === "streaming") {
    return "live";
  }
  if (status === "error") {
    return "offline";
  }
  if (status === "delayed") {
    return "delayed";
  }
  return "connecting";
}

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
}: {
  cameraId: string | null;
  unavailable?: boolean;
}) {
  const { t, lang } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [paused, setPaused] = useState(false);

  const { effectiveStatus, gap, delaySeconds, hasFrame, frameAt } =
    useMjpegStream({
      cameraId,
      canvasRef,
      paused,
      unavailable,
    });

  // Promote the same canvas to the top layer; keep one connection and decoder.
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
  const tone = resolveTone(paused, effectiveStatus);
  const badgeLabel = resolveFeedBadgeLabel(paused, effectiveStatus, gap, t);
  const lagLabel = resolveFeedLagLabel(
    paused,
    effectiveStatus,
    delaySeconds,
    t,
  );
  const showOffline = !paused && effectiveStatus === "error";
  const showLoading =
    !paused && !unavailable && !hasFrame && effectiveStatus !== "error";

  const tool =
    "grid size-10 place-items-center rounded-md bg-black/70 text-white transition-colors duration-150 hover:bg-black [&_svg]:size-4";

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
          <canvas
            ref={canvasRef}
            aria-label={t("feed.alt")}
            role="img"
            className={cn(
              "size-full object-contain",
              (paused || showOffline) && "opacity-40",
            )}
          />
          <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
            <span
              role="status"
              className="inline-flex h-8 items-stretch overflow-hidden rounded-md border border-white/15 bg-black/75 text-caption font-medium"
            >
              <span className="flex items-center gap-2 px-3">
                <span
                  className={cn("size-2", STATUS_DOT[tone])}
                  aria-hidden="true"
                />
                {badgeLabel}
              </span>
              {lagLabel ? (
                <span className="flex items-center border-l border-white/20 bg-black/35 px-2.5 font-mono text-xs font-normal tabular-nums text-white/80">
                  {lagLabel}
                </span>
              ) : null}
            </span>
            <div className="flex gap-1">
              <button
                type="button"
                className={tool}
                aria-pressed={paused}
                aria-label={paused ? t("feed.play") : t("feed.pause")}
                title={paused ? t("feed.play") : t("feed.pause")}
                onClick={() => setPaused((value) => !value)}
              >
                {paused ? (
                  <Play aria-hidden="true" />
                ) : (
                  <Pause aria-hidden="true" />
                )}
              </button>
              {expanded ? (
                <button
                  type="button"
                  autoFocus
                  className={tool}
                  onClick={close}
                  aria-label={t("feed.exitFullscreen")}
                  title={t("feed.exitFullscreen")}
                >
                  <X aria-hidden="true" />
                </button>
              ) : (
                <button
                  ref={expandRef}
                  type="button"
                  className={tool}
                  onClick={() => setExpanded(true)}
                  aria-label={t("feed.fullscreen")}
                  title={t("feed.fullscreen")}
                >
                  <Maximize2 aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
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
                {t("stream.offline")}
              </strong>
              <span className="text-caption text-white/80">
                {resolveOfflineMeta(unavailable, hasFrame, t)}
              </span>
            </div>
          ) : null}
        </div>
      </dialog>
    </div>
  );
}

export default memo(VideoFeed);
