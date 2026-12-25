import test from "node:test";
import assert from "node:assert/strict";
import {
  analyticsAnchor,
  analyticsQuery,
  analyticsLiveStatus,
  bucketMs,
  buildPeakSummary,
  clampPage,
  filterSelectOptions,
  historyExportFilename,
  historyExportQuery,
  historyQuery,
  isNewerSegment,
  needsLogScale,
  numberDuplicateNames,
  pageWindow,
} from "../src/utils/emissionAnalytics.ts";
import {
  isValidRealtimeSegment,
  parseCameraEmissionMessage,
} from "../src/utils/schemas.ts";
import {
  calculateCo2eq,
  ORDERED_EMISSIONS,
  ORDERED_POLLUTANTS,
} from "../src/constants/emissions.ts";
import { EMPTY_VALUE, formatChartTick } from "../src/i18n/format.ts";

const now = "2026-09-10T12:00:00.000Z";
const filter = { timeRange: "1h", from: null, to: null };

test("all visual queries preserve the requested period", () => {
  for (const hours of [1, 3, 12, 24]) {
    const query = analyticsQuery({ ...filter, timeRange: `${hours}h` }, now);
    assert.equal(
      Date.parse(query.to) - Date.parse(query.from),
      hours * 3600000,
    );
    assert.equal(query.source_mode, "CSV_AND_LIVE");
  }
});

test("custom history/export range does not move when new live data arrives", () => {
  const fixed = {
    ...filter,
    from: "2026-09-09T00:00:00.000Z",
    to: "2026-09-10T00:00:00.000Z",
  };
  assert.deepEqual(
    analyticsQuery(fixed, now),
    analyticsQuery(fixed, "2026-09-11T00:00:00.000Z"),
  );
});

test("late processing cannot overwrite a newer observation", () => {
  const latest = { observed_at: now, processed_at: now };
  assert.equal(
    isNewerSegment(
      {
        observed_at: "2026-09-10T11:59:00Z",
        processed_at: "2026-09-10T13:00:00Z",
      },
      latest,
    ),
    false,
  );
  assert.equal(
    isNewerSegment(
      { observed_at: now, processed_at: "2026-09-10T12:01:00Z" },
      latest,
    ),
    true,
  );
  assert.equal(
    isNewerSegment({ observed_at: "invalid", processed_at: now }, latest),
    false,
  );
});

test("freshness ages without receiving another WebSocket update", () => {
  assert.equal(
    analyticsLiveStatus(now, 180, "LIVE", Date.parse(now) + 4000),
    "LIVE",
  );
  assert.equal(
    analyticsLiveStatus(now, 180, "LIVE", Date.parse(now) + 181000),
    "STALE",
  );
  assert.equal(
    analyticsLiveStatus(now, 180, "HISTORICAL", Date.parse(now)),
    "HISTORICAL",
  );
  assert.equal(
    analyticsLiveStatus(null, 180, "LIVE", Date.parse(now)),
    "NO DATA",
  );
});

test("all eight zero pollutants are valid; missing/nonfinite payloads are rejected", () => {
  const row = {
    segment_id: "A",
    corridor_id: "C",
    observed_at: now,
    processed_at: now,
    emissions_kg_h: {
      tsp: 0,
      co: 0,
      nox: 0,
      so2: 0,
      hc: 0,
      co2: 0,
      ch4: 0,
      n2o: 0,
    },
  };
  assert.equal(isValidRealtimeSegment(row), true);
  assert.equal(
    isValidRealtimeSegment({
      ...row,
      emissions_kg_h: { ...row.emissions_kg_h, co2eq: 0 },
    }),
    true,
  );
  assert.equal(
    isValidRealtimeSegment({
      ...row,
      emissions_kg_h: { ...row.emissions_kg_h, co2eq: null },
    }),
    true,
  );
  assert.equal(
    isValidRealtimeSegment({
      ...row,
      emissions_kg_h: { ...row.emissions_kg_h, co2eq: Infinity },
    }),
    false,
  );
  assert.equal(
    isValidRealtimeSegment({ ...row, emissions_kg_h: { co2: 1 } }),
    false,
  );
  assert.equal(
    isValidRealtimeSegment({
      ...row,
      emissions_kg_h: { ...row.emissions_kg_h, co2: Infinity },
    }),
    false,
  );
  assert.equal(isValidRealtimeSegment(null), false);
});

test("CO2eq uses IPCC AR6 GWP100, preserves nulls, and stays out of physical pollutant list", () => {
  assert.equal(calculateCo2eq(100, 2, 0.5), 100 + 27 * 2 + 273 * 0.5);
  assert.equal(calculateCo2eq(0, 0, 0), 0);
  assert.equal(calculateCo2eq(100, null, 0.5), null);
  assert.equal(calculateCo2eq(100, 2, undefined), null);
  assert.equal(calculateCo2eq(NaN, 2, 0.5), null);
  assert.equal(ORDERED_POLLUTANTS.length, 8);
  assert.equal(
    ORDERED_POLLUTANTS.some((item) => item.key === "co2eq"),
    false,
  );
  assert.equal(ORDERED_EMISSIONS.length, 9);
  assert.equal(ORDERED_EMISSIONS[1].key, "co2eq");
  assert.ok(
    parseCameraEmissionMessage({
      camera_id: "cam",
      timestamp: now,
      total_co2_g_per_min: 10,
      total_co2eq_g_per_min: 12.5,
    }),
  );
  assert.equal(
    parseCameraEmissionMessage({
      camera_id: "cam",
      timestamp: now,
      total_co2_g_per_min: 10,
      total_co2eq_g_per_min: Infinity,
    }),
    null,
  );
});

test("pagination window keeps first/last and collapses gaps", () => {
  assert.deepEqual(pageWindow(1, 1), [1]);
  assert.deepEqual(pageWindow(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageWindow(10, 20), [1, "gap", 8, 9, 10, 11, 12, "gap", 20]);
  assert.deepEqual(pageWindow(1, 20), [1, 2, 3, "gap", 20]);
  assert.deepEqual(pageWindow(20, 20), [1, "gap", 18, 19, 20]);
});

test("history page jump clamps invalid input into range", () => {
  assert.equal(clampPage("5", 10), 5);
  assert.equal(clampPage("", 10), 1);
  assert.equal(clampPage("abc", 10), 1);
  assert.equal(clampPage("0", 10), 1);
  assert.equal(clampPage("-3", 10), 1);
  assert.equal(clampPage("999", 10), 10);
  assert.equal(clampPage("7.9", 10), 7);
  assert.equal(clampPage("4", 1), 1);
  assert.equal(clampPage("2", 0), 1);
});

test("duplicate road names are numbered in order; singletons are untouched", () => {
  assert.deepEqual(
    numberDuplicateNames(["Jalan Kenari", "Jalan Kenari", "Jalan Kenari"]),
    ["Jalan Kenari 1", "Jalan Kenari 2", "Jalan Kenari 3"],
  );
  assert.deepEqual(numberDuplicateNames(["A", "B", "A", "A", "B", "C"]), [
    "A 1",
    "B 1",
    "A 2",
    "A 3",
    "B 2",
    "C",
  ]);
  assert.deepEqual(numberDuplicateNames([]), []);
});

test("select search is case-insensitive and trims the query", () => {
  const options = [
    { value: "1", label: "Jalan Kenari 1" },
    { value: "2", label: "Jalan Magelang" },
    { value: "3", label: "Jalan Veteran" },
  ];
  assert.deepEqual(filterSelectOptions(options, "kenari"), [options[0]]);
  assert.deepEqual(filterSelectOptions(options, "  JALAN  "), options);
  assert.deepEqual(filterSelectOptions(options, ""), options);
  assert.deepEqual(filterSelectOptions(options, "zzz"), []);
});

test("chart ticks add calendar context when an analytical range spans days", () => {
  const value = "2026-09-10T12:30:00.000Z";
  const intraday = formatChartTick(
    value,
    "id",
    "2026-09-10T00:00:00.000Z",
    "2026-09-10T23:00:00.000Z",
  );
  const multiDay = formatChartTick(
    value,
    "id",
    "2026-09-08T00:00:00.000Z",
    "2026-09-12T00:00:00.000Z",
  );
  const month = formatChartTick(
    value,
    "id",
    "2026-08-20T00:00:00.000Z",
    "2026-09-12T00:00:00.000Z",
  );
  assert.match(intraday, /\d{2}[:.]\d{2}/);
  assert.match(multiDay, /10\s+Sep/i);
  assert.match(month, /10\s+Sep/i);
  assert.equal(formatChartTick("invalid", "id"), EMPTY_VALUE);
});

test("newest includes CSV and live without an implicit date cutoff", () => {
  const query = analyticsQuery({ ...filter, timeRange: "newest" }, now);
  assert.equal(query.newest, true);
  assert.equal(query.source_mode, "CSV_AND_LIVE");
  assert.equal(query.from, undefined);
  assert.equal(query.to, undefined);
});

test("peak summary selects the highest CO2eq bucket and keeps a bounded bar strip", () => {
  const points = [
    { timestamp: "2026-12-14T01:00:00Z", co2eq_kg_h: 10 },
    { timestamp: "2026-12-14T02:00:00Z", co2eq_kg_h: 30 },
    { timestamp: "2026-12-14T03:00:00Z", co2eq_kg_h: 20 },
    { timestamp: "2026-12-14T04:00:00Z", co2eq_kg_h: null },
  ];
  const summary = buildPeakSummary(points, "1h");
  assert.equal(summary.peakTimestamp, "2026-12-14T02:00:00Z");
  assert.equal(summary.peakValue, 30);
  assert.equal(summary.meanValue, 20);
  assert.equal(summary.deltaPercent, 50);
  assert.equal(summary.windowStart, "2026-12-14T02:00:00Z");
  assert.equal(summary.windowEnd, "2026-12-14T03:00:00.000Z");
  assert.equal(summary.bars.length, 3);
  assert.equal(summary.bars.filter((bar) => bar.isPeak).length, 1);
  assert.equal(
    buildPeakSummary(
      [{ timestamp: "2026-12-14T01:00:00Z", co2eq_kg_h: null }],
      "1h",
    ),
    null,
  );
  assert.equal(buildPeakSummary([], "1h"), null);
  assert.equal(bucketMs("5m"), 300000);
  assert.equal(bucketMs("2h"), 7200000);
  assert.equal(bucketMs("weird"), 3600000);

  const many = Array.from({ length: 60 }, (_, index) => ({
    timestamp: new Date(Date.UTC(2026, 11, 14, 0, index)).toISOString(),
    co2eq_kg_h: index === 37 ? 999 : index,
  }));
  const capped = buildPeakSummary(many, "1m");
  assert.ok(capped.bars.length <= 25);
  assert.ok(capped.bars.some((bar) => bar.isPeak && bar.value === 999));
});

test("log scale is only selected when the positive value ratio exceeds 30", () => {
  assert.equal(needsLogScale([1345, 27.4, 11.8, 2.14]), true);
  assert.equal(needsLogScale([100, 10, 5]), false);
  assert.equal(needsLogScale([10, 0, null, undefined]), false);
  assert.equal(needsLogScale([1000, 0.1]), true);
});

test("history filter queries keep All edge-cacheable, align rolling windows, and localize export filenames", () => {
  const allFilter = { timeRange: "newest", from: null, to: null };
  assert.deepEqual(historyQuery(allFilter, now), {});
  assert.deepEqual(historyExportQuery(allFilter, now), { newest: true });

  const anchorA = analyticsAnchor(Date.parse("2026-12-25T10:15:02.000Z"));
  const anchorB = analyticsAnchor(Date.parse("2026-12-25T10:15:59.000Z"));
  assert.equal(anchorA, anchorB);
  const oneHour = { timeRange: "1h", from: null, to: null };
  const hQuery = historyQuery(oneHour, anchorA);
  assert.equal(Date.parse(hQuery.to) - Date.parse(hQuery.from), 3600000);
  assert.equal(hQuery.source_mode, undefined);

  // Loaded window prevents minute drift between viewing and clicking export.
  assert.deepEqual(
    historyExportQuery(oneHour, "2026-12-25T10:19:00.000Z", {
      from: hQuery.from,
      to: hQuery.to,
    }),
    { from: hQuery.from, to: hQuery.to },
  );

  // WIB custom dates: 2026-12-23T17:00Z = 2026-12-24 00:00 WIB, 2026-12-25T16:59Z = 2026-12-25 23:59 WIB.
  const custom = {
    timeRange: "newest",
    from: "2026-12-23T17:00:00.000Z",
    to: "2026-12-25T16:59:00.000Z",
  };
  assert.deepEqual(historyQuery(custom, now), {
    from: custom.from,
    to: custom.to,
  });
  assert.equal(
    historyExportFilename(allFilter, "id"),
    "riwayat-emisi-semua.csv",
  );
  assert.equal(
    historyExportFilename(allFilter, "en"),
    "emission-history-all.csv",
  );
  assert.equal(
    historyExportFilename({ timeRange: "24h", from: null, to: null }, "id"),
    "riwayat-emisi-24j.csv",
  );
  assert.equal(
    historyExportFilename({ timeRange: "1h", from: null, to: null }, "en"),
    "emission-history-1h.csv",
  );
  assert.equal(
    historyExportFilename(custom, "id"),
    "riwayat-emisi-2026-12-24_2026-12-25.csv",
  );
  assert.equal(
    historyExportFilename(custom, "en"),
    "emission-history-2026-12-24_2026-12-25.csv",
  );
});
