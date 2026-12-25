import type { VehicleKey } from "@/types";

export type LiveVideoMode = "hls" | "mjpeg";

export interface LiveBox {
  id: number | null;
  cls: VehicleKey;
  conf: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  inside_roi: boolean;
}

export interface LiveBoxFrame {
  t: number;
  occupancy: Record<VehicleKey, number>;
  boxes: LiveBox[];
}

export interface LiveBoxesPart {
  part_id: string;
  seq: number;
  camera_id: string;
  pts_start: number;
  duration: number;
  filmed_at: number;
  discontinuity: boolean;
  width: number;
  height: number;
  roi: [number, number][] | null;
  frames: LiveBoxFrame[];
}

export interface LiveFrameReading {
  occupancy: Record<VehicleKey, number>;
  filmedAtMs: number;
  hasDetections: boolean;
}

export interface VideoRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlaylistPartEntry {
  partId: string;
  duration: number;
  filmedAtMs: number | null;
}

export interface InterpolateOptions {
  prevLastFrame?: LiveBoxFrame | null;
  prevPartDuration?: number;
  nextFirstFrame?: LiveBoxFrame | null;
  partDuration?: number;
}

export interface OverlayRenderState {
  roi: [number, number][] | null;
  boxes: LiveBox[];
  showRoi: boolean;
  showBoxes: boolean;
  labels: Record<VehicleKey, string>;
}

const PART_ID_URL_RE =
  /\/parts\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.ts(?:[?#]|$)/;
const RELATIVE_PART_RE =
  /^parts\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.ts(?:[?#]|$)/;
// Beyond this gap between detections, avoid warping boxes across missing data.
const MAX_INTERP_GAP_SECONDS = 0.45;
// Hold single-sided entering/exiting boxes briefly so they do not flicker.
const SINGLE_FRAME_HOLD_SECONDS = 0.12;
const MAX_STALE_HOLD_SECONDS = 1.0;

// Dark-video high-contrast class palette matching design-system dark tokens.
const BOX_STROKE: Record<VehicleKey, string> = {
  car: "#2a9afb",
  motorcycle: "#ff5229",
  bus: "#3aa475",
  truck: "#fec63a",
};
const OUTSIDE_STROKE = "rgba(161, 161, 170, 0.5)";
const ROI_FILL = "rgba(58, 164, 117, 0.16)";
const ROI_STROKE = "rgba(108, 210, 167, 0.9)";
const LABEL_BG = "rgba(16, 16, 19, 0.82)";

export function resolveLiveVideoMode(envValue?: string): LiveVideoMode {
  const normalized = envValue?.trim().toLowerCase();
  return normalized === "mjpeg" ? "mjpeg" : "hls";
}

export function extractPartIdFromUrl(url: string): string | null {
  const trimmed = url.trim();
  const absMatch = PART_ID_URL_RE.exec(trimmed);
  if (absMatch) {
    return absMatch[1];
  }
  const relMatch = RELATIVE_PART_RE.exec(trimmed);
  return relMatch ? relMatch[1] : null;
}

export function parseHlsPlaylistParts(text: string): PlaylistPartEntry[] {
  const entries: PlaylistPartEntry[] = [];
  let pendingDuration = 2.0;
  let pendingPdtMs: number | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) {
      const parsed = Date.parse(line.slice("#EXT-X-PROGRAM-DATE-TIME:".length));
      pendingPdtMs = Number.isFinite(parsed) ? parsed : null;
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const dur = Number.parseFloat(
        line.slice("#EXTINF:".length).split(",")[0],
      );
      pendingDuration = Number.isFinite(dur) && dur > 0 ? dur : 2.0;
      continue;
    }
    if (line.startsWith("#")) {
      continue;
    }
    const partId = extractPartIdFromUrl(line);
    if (partId) {
      entries.push({
        partId,
        duration: pendingDuration,
        filmedAtMs: pendingPdtMs,
      });
      pendingPdtMs = null;
    }
  }
  return entries;
}

export function computeContainRect(
  canvasWidth: number,
  canvasHeight: number,
  videoWidth: number,
  videoHeight: number,
): VideoRect {
  if (
    canvasWidth <= 0 ||
    canvasHeight <= 0 ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return { x: 0, y: 0, width: canvasWidth, height: canvasHeight };
  }
  const scale = Math.min(canvasWidth / videoWidth, canvasHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return {
    x: (canvasWidth - width) / 2,
    y: (canvasHeight - height) / 2,
    width,
    height,
  };
}

function buildTimeline(
  frames: LiveBoxFrame[],
  options: InterpolateOptions,
): LiveBoxFrame[] {
  const timeline: LiveBoxFrame[] = [];
  if (
    options.prevLastFrame &&
    options.prevPartDuration &&
    options.prevPartDuration > 0
  ) {
    timeline.push({
      ...options.prevLastFrame,
      t: options.prevLastFrame.t - options.prevPartDuration,
    });
  }
  for (const frame of frames) {
    timeline.push(frame);
  }
  if (
    options.nextFirstFrame &&
    options.partDuration &&
    options.partDuration > 0
  ) {
    timeline.push({
      ...options.nextFirstFrame,
      t: options.nextFirstFrame.t + options.partDuration,
    });
  }
  return timeline;
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

export function interpolateBoxes(
  frames: LiveBoxFrame[],
  localTime: number,
  options: InterpolateOptions = {},
): { boxes: LiveBox[]; occupancy: Record<VehicleKey, number> | null } {
  const timeline = buildTimeline(frames, options);
  if (timeline.length === 0) {
    return { boxes: [], occupancy: null };
  }

  let before: LiveBoxFrame | null = null;
  let after: LiveBoxFrame | null = null;
  for (const frame of timeline) {
    if (frame.t <= localTime) {
      before = frame;
    } else {
      after = frame;
      break;
    }
  }

  if (before && after) {
    const span = after.t - before.t;
    if (span > 0 && span <= MAX_INTERP_GAP_SECONDS) {
      const alpha = Math.max(0, Math.min(1, (localTime - before.t) / span));
      return {
        boxes: blendFramePair(before, after, alpha, localTime),
        occupancy: alpha < 0.5 ? before.occupancy : after.occupancy,
      };
    }
  }

  const nearest = pickNearestFrame(before, after, localTime);
  if (!nearest || Math.abs(nearest.t - localTime) > MAX_STALE_HOLD_SECONDS) {
    return { boxes: [], occupancy: null };
  }
  return { boxes: nearest.boxes, occupancy: nearest.occupancy };
}

function pickNearestFrame(
  before: LiveBoxFrame | null,
  after: LiveBoxFrame | null,
  localTime: number,
): LiveBoxFrame | null {
  if (before && after) {
    return localTime - before.t <= after.t - localTime ? before : after;
  }
  return before ?? after;
}

function blendFramePair(
  before: LiveBoxFrame,
  after: LiveBoxFrame,
  alpha: number,
  localTime: number,
): LiveBox[] {
  const afterById = new Map<number, LiveBox>();
  for (const box of after.boxes) {
    if (box.id !== null) {
      afterById.set(box.id, box);
    }
  }

  const matchedIds = new Set<number>();
  const blended: LiveBox[] = [];
  const nearBefore = localTime - before.t <= SINGLE_FRAME_HOLD_SECONDS;
  const nearAfter = after.t - localTime <= SINGLE_FRAME_HOLD_SECONDS;

  for (const prev of before.boxes) {
    if (prev.id !== null) {
      const next = afterById.get(prev.id);
      if (next) {
        matchedIds.add(prev.id);
        const dominant = alpha < 0.5 ? prev : next;
        blended.push({
          id: prev.id,
          cls: dominant.cls,
          conf: lerp(prev.conf, next.conf, alpha),
          x1: lerp(prev.x1, next.x1, alpha),
          y1: lerp(prev.y1, next.y1, alpha),
          x2: lerp(prev.x2, next.x2, alpha),
          y2: lerp(prev.y2, next.y2, alpha),
          inside_roi: dominant.inside_roi,
        });
        continue;
      }
    }
    if (nearBefore) {
      blended.push(prev);
    }
  }

  if (nearAfter) {
    for (const next of after.boxes) {
      if (next.id === null || !matchedIds.has(next.id)) {
        blended.push(next);
      }
    }
  }
  return blended;
}

export function resolvePartByEpoch(
  parts: LiveBoxesPart[],
  epochMs: number,
): { part: LiveBoxesPart; localTime: number } | null {
  let best: LiveBoxesPart | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const part of parts) {
    const startMs = part.filmed_at * 1000;
    const endMs = startMs + part.duration * 1000;
    if (epochMs >= startMs - 50 && epochMs <= endMs + 50) {
      const clamped = Math.max(
        0,
        Math.min(part.duration, (epochMs - startMs) / 1000),
      );
      return { part, localTime: clamped };
    }
    const dist = epochMs < startMs ? startMs - epochMs : epochMs - endMs;
    if (dist < bestDistance) {
      bestDistance = dist;
      best = part;
    }
  }
  if (!best || bestDistance > 2500) {
    return null;
  }
  const localTime = Math.max(
    0,
    Math.min(best.duration, (epochMs - best.filmed_at * 1000) / 1000),
  );
  return { part: best, localTime };
}

export function occupancyChanged(
  a: Record<VehicleKey, number> | null,
  b: Record<VehicleKey, number>,
): boolean {
  if (!a) {
    return true;
  }
  return (
    a.car !== b.car ||
    a.motorcycle !== b.motorcycle ||
    a.bus !== b.bus ||
    a.truck !== b.truck
  );
}

export function drawOverlayFrame(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  videoWidth: number,
  videoHeight: number,
  state: OverlayRenderState,
): void {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  if (!state.showRoi && !state.showBoxes) {
    return;
  }

  const rect = computeContainRect(
    canvasWidth,
    canvasHeight,
    videoWidth,
    videoHeight,
  );
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const scale = Math.max(0.75, rect.width / 960);

  if (state.showRoi && state.roi && state.roi.length >= 3) {
    drawRoiPolygon(ctx, rect, state.roi, scale);
  }

  if (!state.showBoxes || state.boxes.length === 0) {
    return;
  }

  const outside = state.boxes.filter((box) => !box.inside_roi);
  const inside = state.boxes.filter((box) => box.inside_roi);

  for (const box of outside) {
    drawVehicleBox(
      ctx,
      rect,
      box,
      state.labels[box.cls] ?? box.cls,
      scale,
      false,
    );
  }
  for (const box of inside) {
    drawVehicleBox(
      ctx,
      rect,
      box,
      state.labels[box.cls] ?? box.cls,
      scale,
      true,
    );
  }
}

function drawRoiPolygon(
  ctx: CanvasRenderingContext2D,
  rect: VideoRect,
  roi: [number, number][],
  scale: number,
): void {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < roi.length; i += 1) {
    const x = rect.x + roi[i][0] * rect.width;
    const y = rect.y + roi[i][1] * rect.height;
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
  ctx.fillStyle = ROI_FILL;
  ctx.fill();
  ctx.strokeStyle = ROI_STROKE;
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.stroke();
  ctx.restore();
}

function drawVehicleBox(
  ctx: CanvasRenderingContext2D,
  rect: VideoRect,
  box: LiveBox,
  classLabel: string,
  scale: number,
  insideRoi: boolean,
): void {
  const x = rect.x + box.x1 * rect.width;
  const y = rect.y + box.y1 * rect.height;
  const w = Math.max(1, (box.x2 - box.x1) * rect.width);
  const h = Math.max(1, (box.y2 - box.y1) * rect.height);
  const stroke = insideRoi
    ? (BOX_STROKE[box.cls] ?? "#fafaf4")
    : OUTSIDE_STROKE;

  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = insideRoi
    ? Math.max(1.75, 2.25 * scale)
    : Math.max(1, 1.25 * scale);
  ctx.strokeRect(x, y, w, h);

  if (insideRoi) {
    const fontSize = Math.round(Math.max(11, Math.min(18, 12 * scale)));
    const padX = Math.round(5 * scale);
    const padY = Math.round(3 * scale);
    const label = box.id !== null ? `#${box.id} ${classLabel}` : classLabel;
    ctx.font = `500 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
    const textWidth = ctx.measureText(label).width;
    const pillH = fontSize + padY * 2;
    const pillW = textWidth + padX * 2;
    const pillX = Math.max(rect.x, Math.min(rect.x + rect.width - pillW, x));
    const pillY = y - pillH - 2 >= rect.y ? y - pillH - 2 : y + 2;

    ctx.fillStyle = LABEL_BG;
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.fillStyle = stroke;
    ctx.fillRect(pillX, pillY, Math.max(2, Math.round(3 * scale)), pillH);
    ctx.fillStyle = "#fafaf4";
    ctx.textBaseline = "middle";
    ctx.fillText(label, pillX + padX + 2, pillY + pillH / 2 + 0.5);
  }
  ctx.restore();
}
