import test from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_API_URL = "https://api.example";
const {
  deleteEmissionHistory,
  fetchCameraEmissions,
  fetchCameras,
  fetchEmissionHistory,
  fetchSegmentEmission,
  fetchSegmentsGeoJSON,
} = await import("../src/services/api.ts");
const { analyticsAnchor, analyticsQuery } =
  await import("../src/utils/emissionAnalytics.ts");

const requests = [];
globalThis.fetch = async (url, init) => {
  requests.push({ url, ...init });
  return Response.json({});
};
const query = { source_mode: "CSV_AND_LIVE" };

test("reads use the HTTP cache until a delete makes it untrustworthy", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const cacheMode = async () => {
    await fetchEmissionHistory(query);
    return requests.at(-1).cache;
  };
  assert.equal(await cacheMode(), "default");
  await deleteEmissionHistory(query, { dry_run: true });
  assert.equal(await cacheMode(), "default");
  await deleteEmissionHistory(query);
  assert.equal(await cacheMode(), "no-cache");
  t.mock.timers.setTime(1_000_000 + 75_000);
  assert.equal(await cacheMode(), "default");
});

test("map and camera reads can be cancelled", async () => {
  const { signal } = new AbortController();
  await fetchCameras(signal);
  await fetchSegmentsGeoJSON(signal);
  await fetchSegmentEmission("SEG-0137", signal);
  await fetchCameraEmissions("cam", 1, signal);
  assert.ok(requests.slice(-4).every((request) => request.signal === signal));
});

test("rolling ranges share one query within a minute", () => {
  const filter = { timeRange: "1h", from: null, to: null };
  const at = (time) =>
    analyticsQuery(filter, analyticsAnchor(Date.parse(time)));
  assert.deepEqual(at("2026-12-23T10:05:01Z"), at("2026-12-23T10:05:59Z"));
  assert.equal(at("2026-12-23T10:05:59Z").to, "2026-12-23T10:05:00.000Z");
});
