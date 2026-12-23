import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_API_URL = "https://api.example";
const { deleteEmissionHistory, exportEmissionHistory, fetchCameras } =
  await import("../src/services/api.ts");

let urls;
let edgeAnswers;
beforeEach(() => {
  process.env.NEXT_PUBLIC_EDGE_CACHE = "true";
  urls = [];
  edgeAnswers = true;
  globalThis.fetch = async (url) => {
    urls.push(url);
    const fromEdge = url.startsWith("/") && edgeAnswers;
    return Response.json(
      {},
      { headers: fromEdge ? { "x-edge-cache": "HIT" } : {} },
    );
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

test("deletes and exports always go to the backend", async () => {
  const query = { source_mode: "CSV_AND_LIVE" };
  await deleteEmissionHistory(query, { dry_run: true });
  // Saving the file needs a DOM, but by then the request was sent.
  await exportEmissionHistory(query, "csv").catch(() => {});
  assert.equal(urls.length, 2);
  assert.ok(urls.every((url) => url.startsWith("https://api.example/api/")));
});
