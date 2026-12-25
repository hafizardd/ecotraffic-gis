import { calculateCo2eq } from "@/constants/emissions";

export interface Co2eqPoint {
  timestamp: string;
  co2eq: number;
}

export interface Co2eqRateSource {
  timestamp: string;
  total_co2eq_g_per_min?: number | null;
  total_co2_g_per_min?: number | null;
  total_ch4_g_per_min?: number | null;
  total_n2o_g_per_min?: number | null;
}

const ROLLING_WINDOW_MS = 30 * 60 * 1000;
export const ROLLING_MAX_POINTS = 50;

export function resolveCo2eqPoint(source: Co2eqRateSource): Co2eqPoint | null {
  const direct = source.total_co2eq_g_per_min;
  const value =
    typeof direct === "number" && Number.isFinite(direct)
      ? direct
      : calculateCo2eq(
          source.total_co2_g_per_min,
          source.total_ch4_g_per_min,
          source.total_n2o_g_per_min,
        );
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  return { timestamp: source.timestamp, co2eq: value };
}

// Live messages arrive about once a second. One point per minute keeps the
// whole window on screen instead of its last few seconds.
function minuteOf(point: Pick<Co2eqPoint, "timestamp">): number {
  return Math.floor(Date.parse(point.timestamp) / 60000);
}

// Returns the previous array reference unchanged when the incoming 1 Hz update
// falls in the same minute with no 0.1 g/min change, avoiding redundant renders.
export function mergeRollingCo2eqPoint(
  previous: Co2eqPoint[],
  point: Co2eqPoint,
): Co2eqPoint[] {
  const pointMinute = minuteOf(point);
  if (!Number.isFinite(pointMinute)) {
    return previous;
  }
  const last = previous.at(-1);
  if (
    last &&
    minuteOf(last) === pointMinute &&
    Math.round(last.co2eq * 10) === Math.round(point.co2eq * 10)
  ) {
    return previous;
  }
  return [...previous.filter((item) => minuteOf(item) !== pointMinute), point]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-ROLLING_MAX_POINTS);
}

export function sliceRollingWindow(rows: Co2eqPoint[]): Co2eqPoint[] {
  if (!rows.length) {
    return rows;
  }
  let latest = Number.NEGATIVE_INFINITY;
  const parsed = rows.map((point) => {
    const time = Date.parse(point.timestamp);
    if (Number.isFinite(time) && time > latest) {
      latest = time;
    }
    return { point, time };
  });
  if (!Number.isFinite(latest)) {
    return rows;
  }
  return parsed
    .filter(
      ({ time }) =>
        Number.isFinite(time) &&
        time >= latest - ROLLING_WINDOW_MS &&
        time <= latest,
    )
    .map(({ point }) => point);
}
