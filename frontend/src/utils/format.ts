export const MISSING_LABEL = "Data tidak tersedia";

function isMissing(v: unknown): v is null | undefined {
  if (v === null || v === undefined) {
    return true;
  }
  return typeof v === "number" && !Number.isFinite(v);
}

// Canonical number display: Indonesian notation, at most two decimals, no
// forced trailing zeros (57 stays "57", 8.214 -> "8,21").
export function formatNumber(
  v: number | null | undefined,
  maxFractionDigits = 2,
): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: maxFractionDigits,
  }).format(v as number);
}

// Raw backend identifiers (camera slugs, method keys) leak snake_case into the
// UI. One humanizer so every panel renders the same form.
const DISPLAY_ACRONYMS = new Set([
  "atcs",
  "ptz",
  "fm",
  "pku",
  "bpk",
  "smpn",
  "dprd",
  "jl",
  "km",
  "rs",
  "sma",
  "smk",
]);

export function toDisplayName(value: string | null | undefined): string {
  if (!value) {
    return MISSING_LABEL;
  }
  const words = value
    .split("_")
    .filter(Boolean)
    .map((token) =>
      DISPLAY_ACRONYMS.has(token.toLowerCase())
        ? token.toUpperCase()
        : token.charAt(0).toUpperCase() + token.slice(1).toLowerCase(),
    );
  return words.length > 0 ? words.join(" ") : MISSING_LABEL;
}

export const formatCameraName = toDisplayName;

// Population "method" keys from the backend are technical identifiers.
export const METHOD_LABELS: Record<string, string> = {
  segment_centroid_within: "Titik pusat segmen di dalam wilayah",
  kernel_density_estimation: "Estimasi kepadatan kernel",
  dasymetric_areal_weighting: "Pembobotan area dasimetrik",
};

export function formatMethodLabel(method: string | null | undefined): string {
  if (!method) {
    return MISSING_LABEL;
  }
  return METHOD_LABELS[method] ?? toDisplayName(method);
}

// Source/mode enums are internal; never render them raw in the UI.
const SOURCE_MODE_LABELS: Record<string, string> = {
  LIVE: "Data langsung",
  HISTORICAL: "Data historis",
  REPLAY: "Data statis",
  SNAPSHOT_REAL: "Pemantauan berkala",
  SYNTHETIC: "Perkiraan",
};

export function formatSourceMode(mode: string | null | undefined): string {
  if (!mode) {
    return MISSING_LABEL;
  }
  return SOURCE_MODE_LABELS[mode] ?? toDisplayName(mode);
}

const CALCULATION_MODE_LABELS: Record<string, string> = {
  live_occupancy_estimate: "Perkiraan dari kamera langsung",
  flow_based_segment: "Hitungan arus kendaraan",
  replay_hourly_mean: "Rata-rata jam data statis",
};

export function formatCalculationMode(mode: string | null | undefined): string {
  if (!mode) {
    return MISSING_LABEL;
  }
  return CALCULATION_MODE_LABELS[mode] ?? toDisplayName(mode);
}

const SEMANTICS_LABELS: Record<string, string> = {
  interval_count: "Hitungan arus",
  snapshot_occupancy: "Pemantauan berkala",
  vehicles_per_hour: "Kendaraan per jam",
  mean_observed_snapshot_count: "Rata-rata pemantauan berkala",
  unknown: "Tidak diketahui",
};

export function formatSemantics(semantics: string | null | undefined): string {
  if (!semantics) {
    return MISSING_LABEL;
  }
  return SEMANTICS_LABELS[semantics] ?? toDisplayName(semantics);
}

export function fmtIntId(v: number | null | undefined): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(
    v as number,
  );
}

export function fmtFloatId(v: number | null | undefined, digits = 2): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v as number);
}

export function fmtEmissionId(
  v: number | null | undefined,
  unit = "g/jam",
): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return `${fmtFloatId(v, 2)} ${unit}`;
}

export function fmtVehicleId(v: number | null | undefined): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(
    v as number,
  );
}

export function fmtKm(v: number | null | undefined): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return `${fmtFloatId(v, 2)} km`;
}

export function fmtPercentId(v: number | null | undefined, digits = 1): string {
  if (isMissing(v)) {
    return MISSING_LABEL;
  }
  return new Intl.NumberFormat("id-ID", {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v as number);
}

export function fmtDateTimeId(iso: string | null | undefined): string {
  if (!iso) {
    return MISSING_LABEL;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return MISSING_LABEL;
  }
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

// Chart ticks adapt to the selected analytical window. Time-only labels are
// useful intraday, but become ambiguous as soon as a custom range spans days.
export function fmtChartTickId(
  iso: string | null | undefined,
  from?: string | null,
  to?: string | null,
): string {
  if (!iso) {
    return MISSING_LABEL;
  }
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) {
    return MISSING_LABEL;
  }
  const start = from ? Date.parse(from) : Number.NaN;
  const end = to ? Date.parse(to) : Number.NaN;
  const duration =
    Number.isFinite(start) && Number.isFinite(end) ? Math.abs(end - start) : 0;
  let options: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
  };
  if (duration > 7 * 86400000) {
    options = { day: "2-digit", month: "short" };
  } else if (duration > 24 * 3600000) {
    options = { day: "2-digit", month: "short", hour: "2-digit" };
  }
  return value.toLocaleString("id-ID", options).replace(".", ":");
}
