import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_API_URL = "https://api.example";
const { exportEmissionHistory, ExportRequestError, fetchCameras } =
  await import("../src/services/api.ts");

let urls;
let inits;
let edgeAnswers;
let nextStatus;
beforeEach(() => {
  process.env.NEXT_PUBLIC_EDGE_CACHE = "true";
  urls = [];
  inits = [];
  edgeAnswers = true;
  nextStatus = 200;
  globalThis.fetch = async (url, init) => {
    urls.push(url);
    inits.push(init);
    const fromEdge = url.startsWith("/") && edgeAnswers;
    return Response.json(nextStatus >= 400 ? { detail: "too large" } : {}, {
      status: nextStatus,
      headers: fromEdge ? { "x-edge-cache": "HIT" } : {},
    });
  };
});
afterEach(() => {
  delete process.env.NEXT_PUBLIC_EDGE_CACHE;
});

test("dashboard reads use the edge cache on the same origin", async () => {
  await fetchCameras();
  assert.deepEqual(urls, ["/api/cameras"]);
});

test("reads go to the backend when the Worker did not answer", async () => {
  edgeAnswers = false;
  await fetchCameras();
  assert.deepEqual(urls, ["/api/cameras", "https://api.example/api/cameras"]);
});

test("exports always go to the backend with order, no-store, and typed HTTP status errors", async () => {
  const query = {
    from: "2026-12-24T00:00:00.000Z",
    to: "2026-12-25T00:00:00.000Z",
  };
  // Saving the file needs a DOM, but by then the request was sent.
  await exportEmissionHistory(query, "csv", { order: "asc" }).catch(() => {});
  assert.equal(urls.length, 1);
  assert.ok(
    urls[0].startsWith("https://api.example/api/analytics/emissions/export?"),
  );
  const sent = new URL(urls[0]);
  assert.equal(sent.searchParams.get("format"), "csv");
  assert.equal(sent.searchParams.get("order"), "asc");
  assert.equal(sent.searchParams.get("from"), query.from);
  assert.equal(sent.searchParams.get("to"), query.to);
  assert.equal(inits[0]?.cache, "no-store");

  nextStatus = 413;
  await assert.rejects(
    () => exportEmissionHistory({ newest: true }, "csv", { order: "desc" }),
    (error) => error instanceof ExportRequestError && error.status === 413,
  );
});
