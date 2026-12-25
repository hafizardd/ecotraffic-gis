"use client";

import type { RefObject } from "react";
import { cn } from "cn";
import { Maximize2, Pause, Pentagon, Play, Scan, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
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

const TOOL_BASE =
  "grid size-10 place-items-center rounded-md border border-white/15 bg-black/75 text-white transition-colors duration-150 hover:bg-black pointer-coarse:size-11";
const TOOL_OFF = "border-white/10 bg-black/45 text-white/50 hover:text-white";

export default function VideoHudControls({
  status,
  gap,
  delaySeconds,
  showOverlayToggles,
  showBoxes,
  showRoi,
  paused,
  expanded,
  expandRef,
  onToggleBoxes,
  onToggleRoi,
  onTogglePause,
  onExpand,
  onClose,
}: {
  status: StreamStatus;
  gap: number;
  delaySeconds: number;
  showOverlayToggles: boolean;
  showBoxes: boolean;
  showRoi: boolean;
  paused: boolean;
  expanded: boolean;
  expandRef: RefObject<HTMLButtonElement | null>;
  onToggleBoxes: () => void;
  onToggleRoi: () => void;
  onTogglePause: () => void;
  onExpand: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const tone = resolveTone(paused, status);
  const badgeLabel = resolveFeedBadgeLabel(paused, status, gap, t);
  const lagLabel = resolveFeedLagLabel(paused, status, delaySeconds, t);

  return (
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
        {showOverlayToggles ? (
          <>
            <button
              type="button"
              className={cn(TOOL_BASE, !showBoxes && TOOL_OFF)}
              aria-pressed={showBoxes}
              aria-label={showBoxes ? t("feed.hideBoxes") : t("feed.showBoxes")}
              title={showBoxes ? t("feed.hideBoxes") : t("feed.showBoxes")}
              onClick={onToggleBoxes}
            >
              <Scan className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={cn(TOOL_BASE, !showRoi && TOOL_OFF)}
              aria-pressed={showRoi}
              aria-label={showRoi ? t("feed.hideRoi") : t("feed.showRoi")}
              title={showRoi ? t("feed.hideRoi") : t("feed.showRoi")}
              onClick={onToggleRoi}
            >
              <Pentagon className="size-4" aria-hidden="true" />
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={TOOL_BASE}
          aria-pressed={paused}
          aria-label={paused ? t("feed.play") : t("feed.pause")}
          title={paused ? t("feed.play") : t("feed.pause")}
          onClick={onTogglePause}
        >
          {paused ? (
            <Play className="size-4" aria-hidden="true" />
          ) : (
            <Pause className="size-4" aria-hidden="true" />
          )}
        </button>
        {expanded ? (
          <button
            type="button"
            autoFocus
            className={TOOL_BASE}
            onClick={onClose}
            aria-label={t("feed.exitFullscreen")}
            title={t("feed.exitFullscreen")}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            ref={expandRef}
            type="button"
            className={TOOL_BASE}
            onClick={onExpand}
            aria-label={t("feed.fullscreen")}
            title={t("feed.fullscreen")}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
