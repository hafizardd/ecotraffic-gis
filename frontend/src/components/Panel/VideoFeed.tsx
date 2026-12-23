"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play, TriangleAlert, X } from "lucide-react";
import { API_BASE } from "@/services/api";
import { readMjpeg } from "@/services/mjpeg";
import { reportTelemetry } from "@/services/telemetry";
import { useLanguage } from "@/context/LanguageContext";
import { formatTimeWib } from "@/i18n/format";
import { LOCATION_LINE } from "@/constants/location";

export type StreamStatus = "loading" | "streaming" | "delayed" | "error";

export default function VideoFeed({
  cameraId,
  unavailable = false,
  onStatusChange,
}: {
  cameraId: string | null;
  unavailable?: boolean;
  onStatusChange?: (status: StreamStatus) => void;
}) {
  const { t, lang } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState<StreamStatus>("loading");
  const [gap, setGap] = useState(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [frameAt, setFrameAt] = useState<number | null>(null);
  const effectiveStatus: StreamStatus = unavailable ? "error" : status;

  useEffect(() => {
    onStatusChange?.(effectiveStatus);
  }, [effectiveStatus, onStatusChange]);

  // Promote the same canvas to the top layer; keep one connection and decoder.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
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
    dialog.show();
  }, [expanded]);

  // Reset the retained image only when the camera changes; pausing keeps it.
  useEffect(() => {
    if (!cameraId) return;
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      setHasFrame(false);
      setFrameAt(null);
      setGap(0);
      setStatus("loading");
    });
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    return () => {
      disposed = true;
    };
  }, [cameraId]);

  useEffect(() => {
    if (!cameraId || paused || unavailable) return;
    let disposed = false;
    let controller: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let backoff = 1000;
    let lastFrame = performance.now();
    let waitingSince = lastFrame;
    let received = false;
    let lastId: string | undefined;
    let attemptStarted = lastFrame;
    let failed = false;
    let timeoutReported = false;
    const connect = async () => {
      if (disposed || document.hidden) return;
      const attempt = new AbortController();
      controller = attempt;
      waitingSince = performance.now();
      attemptStarted = waitingSince;
      timeoutReported = false;
      failed = false;
      setStatus(received ? "delayed" : "loading");
      try {
        if (!API_BASE) throw new Error("API unavailable");
        const response = await fetch(
          `${API_BASE}/api/cameras/${encodeURIComponent(cameraId)}/tracked.mjpg`,
          { signal: attempt.signal, cache: "no-store" },
        );
        if (!response.ok || !response.body)
          throw new Error("Stream unavailable");
        await readMjpeg(response.body, async (jpeg, metadata) => {
          if (metadata.id && metadata.id === lastId) return;
          const bitmap = await createImageBitmap(
            new Blob([jpeg], { type: "image/jpeg" }),
          );
          try {
            if (disposed || attempt.signal.aborted) return;
            const canvas = canvasRef.current;
            const context = canvas?.getContext("2d");
            if (!canvas || !context)
              throw new Error("Video rendering unavailable");
            if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
            if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
            context.drawImage(bitmap, 0, 0);
            if (!received)
              reportTelemetry(
                "video_load_event",
                "video",
                "ok",
                performance.now() - waitingSince,
              );
            lastId = metadata.id;
            received = true;
            lastFrame = performance.now() - metadata.ageMs;
            if (metadata.ageMs < 3000) backoff = 1000;
            setGap(Math.floor(metadata.ageMs / 1000));
            setFrameAt(Date.now() - metadata.ageMs);
            setHasFrame(true);
            setStatus(metadata.ageMs >= 3000 ? "delayed" : "streaming");
          } finally {
            bitmap.close();
          }
        });
      } catch {
        if (disposed || attempt.signal.aborted) return;
        failed = true;
        setStatus("error");
        reportTelemetry(
          "video_error",
          "video",
          "error",
          performance.now() - waitingSince,
        );
        retry = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    };
    const timer = setInterval(() => {
      if (document.hidden) return;
      const elapsed = performance.now() - lastFrame;
      setGap(Math.floor(elapsed / 1000));
      if (!failed && elapsed >= 3000) setStatus("delayed");
      if (!timeoutReported && elapsed >= 15000) {
        reportTelemetry("video_loading_timeout", "video", "timeout", elapsed);
        timeoutReported = true;
      }
      if (
        !failed &&
        elapsed >= 30000 &&
        performance.now() - attemptStarted >= 30000
      ) {
        controller?.abort();
        failed = true;
        setStatus("error");
        retry = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    }, 1000);
    const visibility = () => {
      controller?.abort();
      clearTimeout(retry);
      if (!document.hidden) void connect();
    };
    document.addEventListener("visibilitychange", visibility);
    void connect();
    return () => {
      disposed = true;
      controller?.abort();
      clearTimeout(retry);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [cameraId, paused, unavailable]);

  const close = () => {
    setExpanded(false);
    requestAnimationFrame(() => expandRef.current?.focus());
  };
  const frameTime = frameAt != null ? formatTimeWib(frameAt, lang, true) : null;
  const tone = paused
    ? "paused"
    : effectiveStatus === "streaming"
      ? "live"
      : effectiveStatus === "error"
        ? "offline"
        : effectiveStatus === "delayed"
          ? "delayed"
          : "connecting";
  const badgeLabel = paused
    ? t("feed.status.paused")
    : effectiveStatus === "streaming"
      ? t("feed.status.live")
      : effectiveStatus === "error"
        ? t("feed.status.offline")
        : effectiveStatus === "delayed"
          ? gap > 0
            ? t("status.delayedWithGap", { n: gap })
            : t("feed.status.delayed")
          : t("feed.status.connecting");
  const showOffline = !paused && effectiveStatus === "error";
  const showLoading =
    !paused && !unavailable && !hasFrame && effectiveStatus !== "error";

  return (
    <div className="feed-dialog-wrap">
      <dialog
        ref={dialogRef}
        aria-label={t("feed.aria")}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClick={(event) => {
          if (expanded && event.target === event.currentTarget) close();
        }}
        className={
          expanded ? "feed-dialog feed-dialog--expanded" : "feed-dialog"
        }
      >
        <div className="feed-frame" data-paused={paused} data-status={tone}>
          <canvas
            ref={canvasRef}
            aria-label={t("feed.alt")}
            role="img"
            className="feed-canvas"
          />
          <div className="feed-shade" aria-hidden="true" />
          {hasFrame && !paused && !showOffline && (
            <span className="feed-area-tag">
              <span className="dot" aria-hidden="true" />
              {t("feed.roiTag")}
            </span>
          )}
          <div className="feed-topbar">
            <span
              className="feed-live"
              data-label={tone}
              role="status"
              aria-live="polite"
            >
              <span className="dot" aria-hidden="true" />
              <span>{badgeLabel}</span>
            </span>
            <div className="feed-tools">
              <button
                type="button"
                className="feed-tool"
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
                  className="feed-tool"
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
                  className="feed-tool"
                  onClick={() => setExpanded(true)}
                  aria-label={t("feed.fullscreen")}
                  title={t("feed.fullscreen")}
                >
                  <Maximize2 aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          <div className="f-media">
            <div className="f-left">
              <b>{frameTime ? t("feed.imageTime", { t: frameTime }) : ""}</b>
            </div>
            <span>{LOCATION_LINE}</span>
          </div>
          {showLoading && (
            <div className="stream-layer stream-loading" role="status">
              <span className="stream-spinner" aria-hidden="true" />
              <strong>{t("stream.loading")}</strong>
              <span>{t("stream.loadingMeta")}</span>
            </div>
          )}
          {showOffline && (
            <div className="stream-layer stream-offline" role="alert">
              <TriangleAlert className="stream-icon" aria-hidden="true" />
              <strong>{t("stream.offline")}</strong>
              <span>
                {unavailable
                  ? t("stream.unavailableMeta")
                  : t("stream.offlineMeta")}
              </span>
            </div>
          )}
          {paused && (
            <div className="stream-layer stream-paused" role="status">
              <strong>{t("feed.status.paused")}</strong>
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}
