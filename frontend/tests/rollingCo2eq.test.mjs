import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeRollingCo2eqPoint,
  resolveCo2eqPoint,
  sliceRollingWindow,
} from "../src/utils/rollingCo2eq.ts";
import { readEmissionRate } from "../src/components/Panel/emissionReading.ts";

test("resolveCo2eqPoint prefers server total_co2eq_g_per_min and falls back to GWP100", () => {
  assert.deepEqual(
    resolveCo2eqPoint({
      timestamp: "2026-12-25T10:00:00Z",
      total_co2eq_g_per_min: 6830.26,
      total_co2_g_per_min: 6756,
      total_ch4_g_per_min: 2.18,
      total_n2o_g_per_min: 0.06,
    }),
    { timestamp: "2026-12-25T10:00:00Z", co2eq: 6830.26 },
  );

  // Rolling-deploy fallback when legacy WS payload lacks total_co2eq_g_per_min.
  assert.deepEqual(
    resolveCo2eqPoint({
      timestamp: "2026-12-25T10:00:00Z",
      total_co2_g_per_min: 100,
      total_ch4_g_per_min: 2,
      total_n2o_g_per_min: 0.5,
    }),
    { timestamp: "2026-12-25T10:00:00Z", co2eq: 100 + 27 * 2 + 273 * 0.5 },
  );

  // Missing CH4 or N2O never coerces to zero.
  assert.equal(
    resolveCo2eqPoint({
      timestamp: "2026-12-25T10:00:00Z",
      total_co2_g_per_min: 100,
      total_ch4_g_per_min: null,
      total_n2o_g_per_min: 0.5,
    }),
    null,
  );
});

test("mergeRollingCo2eqPoint buckets per minute and preserves reference on negligible 1 Hz updates", () => {
  const initial = [{ timestamp: "2026-12-25T10:00:10Z", co2eq: 100.01 }];
  // Same minute and identical at 0.1 g/min precision -> exact same array reference.
  const sameRef = mergeRollingCo2eqPoint(initial, {
    timestamp: "2026-12-25T10:00:45Z",
    co2eq: 100.04,
  });
  assert.equal(sameRef, initial);

  // Meaningful change in the same minute replaces that minute bucket.
  const replaced = mergeRollingCo2eqPoint(initial, {
    timestamp: "2026-12-25T10:00:50Z",
    co2eq: 105.2,
  });
  assert.deepEqual(replaced, [
    { timestamp: "2026-12-25T10:00:50Z", co2eq: 105.2 },
  ]);

  // New minute appends in sorted order.
  const appended = mergeRollingCo2eqPoint(replaced, {
    timestamp: "2026-12-25T10:01:05Z",
    co2eq: 110.0,
  });
  assert.equal(appended.length, 2);
  assert.equal(appended[1].co2eq, 110.0);
});

test("sliceRollingWindow retains only points within the trailing 30 minutes", () => {
  const points = [
    { timestamp: "2026-12-25T09:29:00Z", co2eq: 10 },
    { timestamp: "2026-12-25T09:30:00Z", co2eq: 20 },
    { timestamp: "2026-12-25T10:00:00Z", co2eq: 30 },
  ];
  assert.deepEqual(sliceRollingWindow(points), points.slice(1));
});

test("readEmissionRate falls back to GWP100 for CO2eq when legacy payload omits it", () => {
  const reading = {
    total_co2_g_per_min: 100,
    total_ch4_g_per_min: 1,
    total_n2o_g_per_min: 1,
    total_co2_kg_per_hr: 6,
    total_ch4_kg_per_hr: 0.06,
    total_n2o_kg_per_hr: 0.06,
  };
  assert.equal(readEmissionRate(reading, "total_co2eq_g_per_min"), 400);
  assert.equal(
    readEmissionRate(reading, "total_co2eq_kg_per_hr"),
    6 + 27 * 0.06 + 273 * 0.06,
  );
  assert.equal(
    readEmissionRate(
      { ...reading, total_co2eq_g_per_min: 401.2 },
      "total_co2eq_g_per_min",
    ),
    401.2,
  );
});
