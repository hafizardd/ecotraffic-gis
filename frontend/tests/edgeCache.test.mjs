import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { isCacheablePath, isLiveHlsPath } from "../worker/index.ts";

const HOST = "https://dashboard.example";
const LATEST = "/api/analytics/emissions/latest";
const FRESH = "public, max-age=15, stale-while-revalidate=60";
const env = {
  API_ORIGIN: "https://space.example",
  ASSETS: { fetch: async () => new Response("asset") },
};
let stored;
let asked;
let answer;

beforeEach(() => {
  stored = new Map();
  asked = [];
  answer = () => backend("v1");
  globalThis.caches = {
    open: async () => ({
      match: async (key) => stored.get(key)?.clone(),
      put: async (key, response) => void stored.set(key, response),
    }),
  };
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), headers: new Headers(init.headers) });
    return answer();
  };
});

function backend(body, headers = {}) {
  return Response.json(body, {
    headers: {
      "cache-control": FRESH,
      etag: `W/"${body}"`,
      "x-cache": "MISS",
      vary: "Origin",
      "set-cookie": "a=b",
      ...headers,
    },
  });
}

/** Send a request and wait for the Worker's background work too. */
async function send(path, init) {
  const background = [];
  const response = await worker.fetch(new Request(HOST + path, init), env, {
    waitUntil: (promise) => background.push(promise),
  });
  for (const promise of background) {
    await promise;
  }
  return response;
}

const stateOf = (response) => response.headers.get("x-edge-cache");
const freeze = (t) => t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });

test("only the backend's cacheable paths are cached", () => {
  const cacheable = [
    "/api/cameras",
    "/api/cameras/cam",
    "/api/cameras/cam/emissions",
    "/api/emissions/SEG-0137",
    "/api/segments/geojson",
    LATEST,
    "/api/analytics/emissions/history",
  ];
  const others = [
    "/api/cameras/cam/snapshot",
    "/api/cameras/cam/tracks",
    "/api/cameras/cam/tracked.mjpg",
    "/api/cameras/cam/live/index.m3u8",
    "/api/analytics/emissions/export",
    "/api/chat/bangjo",
    "/api/telemetry",
    "/ws/emissions",
    "/",
  ];
  assert.deepEqual(cacheable.filter(isCacheablePath), cacheable);
  assert.deepEqual(others.filter(isCacheablePath), []);
});

test("other routes and methods fall through to the static assets", async () => {
  const requests = [
    ["/history"],
    ["/api/analytics/emissions/export"],
    ["/api/analytics/emissions/history", { method: "DELETE" }],
  ];
  for (const [path, init] of requests) {
    assert.equal(await (await send(path, init)).text(), "asset");
  }
  assert.equal(asked.length, 0);
});

test("a copy is fresh for 15 s, stale for 60 s, then gone", async (t) => {
  freeze(t);
  assert.equal(stateOf(await send(LATEST)), "MISS");

  t.mock.timers.setTime(1_005_000);
  const hit = await send(LATEST);
  assert.equal(stateOf(hit), "HIT");
  assert.equal(await hit.json(), "v1");
  // Browsers get what is left of the window, not a new one.
  assert.equal(
    hit.headers.get("cache-control"),
    "public, max-age=10, stale-while-revalidate=60",
  );
  assert.equal(asked.length, 1);

  answer = () => backend("v2");
  t.mock.timers.setTime(1_074_000);
  const stale = await send(LATEST);
  assert.equal(stateOf(stale), "STALE");
  assert.equal(await stale.json(), "v1");
  assert.equal(stale.headers.get("cache-control"), "no-cache");
  // Otherwise the backend could answer with a stale copy of its own.
  assert.equal(asked.at(-1).headers.get("cache-control"), "no-cache");
  assert.equal(await (await send(LATEST)).json(), "v2");
  assert.equal(asked.length, 2);

  t.mock.timers.setTime(1_074_000 + 75_000);
  assert.equal(stateOf(await send(LATEST)), "MISS");
});

test("a copy that is already old at the backend is not fresh for longer", async (t) => {
  freeze(t);
  answer = () =>
    backend("v1", {
      "cache-control": "public, max-age=3, stale-while-revalidate=60",
    });
  await send(LATEST);
  t.mock.timers.setTime(1_004_000);
  assert.equal(stateOf(await send(LATEST)), "STALE");
});

for (const directive of ["no-cache", "max-age=0"]) {
  test(`${directive} skips the edge and replaces its copy`, async () => {
    await send(LATEST);
    answer = () => backend("v2");
    const response = await send(LATEST, {
      headers: { "cache-control": directive },
    });
    assert.equal(stateOf(response), "REVALIDATED");
    assert.equal(await response.json(), "v2");
    assert.equal(asked.at(-1).headers.get("cache-control"), "no-cache");
    assert.equal(await (await send(LATEST)).json(), "v2");
  });
}

test("a stale backend copy is passed on but never stored", async () => {
  const answers = [
    backend("old", { "cache-control": "no-cache", "x-cache": "STALE" }),
    backend("new"),
  ];
  answer = () => answers.shift();
  const first = await send(LATEST);
  assert.equal(await first.json(), "old");
  assert.equal(first.headers.get("cache-control"), "no-cache");
  const second = await send(LATEST);
  assert.equal(stateOf(second), "HIT");
  assert.equal(await second.json(), "new");
});

test("errors and other content types are passed on but never stored", async () => {
  const answers = [
    Response.json({ detail: "bad range" }, { status: 422 }),
    new Response("<html>", {
      headers: { "content-type": "text/html", "cache-control": FRESH },
    }),
  ];
  for (const response of answers) {
    answer = () => response;
    assert.equal((await send(LATEST)).status, response.status);
  }
  assert.equal(stored.size, 0);
});

test("a matching ETag gets a 304 from the edge and from the backend", async () => {
  const conditional = { headers: { "if-none-match": 'W/"v1"' } };
  for (const state of ["MISS", "HIT"]) {
    const response = await send(LATEST, conditional);
    assert.equal(response.status, 304);
    assert.equal(stateOf(response), state);
    assert.equal(response.headers.get("etag"), 'W/"v1"');
    assert.equal(await response.text(), "");
  }
  answer = () => backend("v2");
  const changed = await send(LATEST, {
    headers: { ...conditional.headers, "cache-control": "max-age=0" },
  });
  assert.equal(changed.status, 200);
});

test("query order does not matter and different queries stay apart", async () => {
  await send(`${LATEST}?to=2&from=1`);
  assert.equal(stateOf(await send(`${LATEST}?from=1&to=2`)), "HIT");
  assert.equal(stateOf(await send(`${LATEST}?from=1&to=3`)), "MISS");
  assert.equal(asked[0].url, `${env.API_ORIGIN}${LATEST}?from=1&to=2`);
});

test("details of one exchange with the backend are dropped", async () => {
  await send(LATEST);
  const { headers } = await send(LATEST);
  for (const name of ["set-cookie", "vary", "x-fresh-until", "x-stale-until"]) {
    assert.equal(headers.get(name), null);
  }
});

test("requests still reach the backend when the edge cache fails", async (t) => {
  t.mock.method(console, "warn", () => {});
  const broken = async () => {
    throw new Error("cache is down");
  };
  globalThis.caches = { open: async () => ({ match: broken, put: broken }) };
  assert.equal(await (await send(LATEST)).json(), "v1");
  globalThis.caches = { open: broken };
  assert.equal(await (await send(LATEST)).json(), "v1");
});

test("a failed refresh keeps the stale copy", async (t) => {
  t.mock.method(console, "warn", () => {});
  freeze(t);
  await send(LATEST);
  t.mock.timers.setTime(1_020_000);
  answer = () => Promise.reject(new Error("offline"));
  assert.equal(stateOf(await send(LATEST)), "STALE");
  assert.equal(stateOf(await send(LATEST)), "STALE");
});

test("an unreachable backend is reported without the edge header", async (t) => {
  t.mock.method(console, "warn", () => {});
  answer = () => Promise.reject(new Error("offline"));
  const response = await send(LATEST);
  assert.equal(response.status, 502);
  assert.equal(stateOf(response), null);
});

test("live HLS path matcher accepts playlists, .ts parts, and .json boxes only", () => {
  const allowed = [
    "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8",
    "/api/cameras/atcs_balaikota_timur/hls/parts/abc123_000001.ts",
    "/api/cameras/atcs_balaikota_timur/hls/parts/abc123_000001.json",
  ];
  const rejected = [
    "/api/cameras/atcs_balaikota_timur/live/playlist.m3u8",
    "/api/cameras/atcs_balaikota_timur/tracked.mjpg",
    "/api/cameras/atcs_balaikota_timur/hls/parts/../secret.ts",
    "/api/cameras/atcs_balaikota_timur/hls/parts/bad.name.ts",
    "/api/cameras/atcs_balaikota_timur/hls/parts/abc123_000001.mp4",
  ];
  assert.deepEqual(allowed.filter(isLiveHlsPath), allowed);
  assert.deepEqual(rejected.filter(isLiveHlsPath), []);
});

test("live HLS playlist caches for 1 s while video parts and boxes cache for 60 s", async (t) => {
  freeze(t);
  const playlistPath = "/api/cameras/cam/hls/playlist.m3u8";
  const partTsPath = "/api/cameras/cam/hls/parts/gen1_000001.ts";
  const partJsonPath = "/api/cameras/cam/hls/parts/gen1_000001.json";

  answer = () =>
    new Response("#EXTM3U\nparts/gen1_000001.ts\n", {
      headers: {
        "content-type": "application/vnd.apple.mpegurl",
        "cache-control": "public, max-age=1",
      },
    });
  const plMiss = await send(playlistPath);
  assert.equal(stateOf(plMiss), "MISS");
  assert.equal(plMiss.headers.get("cache-control"), "public, max-age=1");

  t.mock.timers.setTime(1_000_500);
  const plHit = await send(playlistPath);
  assert.equal(stateOf(plHit), "HIT");
  assert.equal(asked.length, 1);

  t.mock.timers.setTime(1_001_200);
  const plExpired = await send(playlistPath);
  assert.equal(stateOf(plExpired), "MISS");
  assert.equal(asked.length, 2);

  // Video part (.ts) and box JSON stay cached for 60 s with immutable flag.
  answer = () =>
    new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
      headers: {
        "content-type": "video/MP2T",
        "cache-control": "public, max-age=60, immutable",
      },
    });
  assert.equal(stateOf(await send(partTsPath)), "MISS");
  t.mock.timers.setTime(1_031_200);
  const tsHit = await send(partTsPath);
  assert.equal(stateOf(tsHit), "HIT");
  assert.match(tsHit.headers.get("cache-control") ?? "", /immutable/);

  answer = () =>
    Response.json(
      { part_id: "gen1_000001", frames: [] },
      { headers: { "cache-control": "public, max-age=60, immutable" } },
    );
  assert.equal(stateOf(await send(partJsonPath)), "MISS");
  const jsonHit = await send(partJsonPath);
  assert.equal(stateOf(jsonHit), "HIT");
  assert.equal((await jsonHit.json()).part_id, "gen1_000001");

  t.mock.timers.setTime(1_062_000);
  assert.equal(stateOf(await send(partTsPath)), "MISS");
});

test("live HLS errors, missing parts, empty bodies, and HTML pages are never cached", async (t) => {
  t.mock.method(console, "warn", () => {});
  const partTsPath = "/api/cameras/cam/hls/parts/gen1_000099.ts";
  const badResponses = [
    new Response(JSON.stringify({ detail: "Video part not found." }), {
      status: 404,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    }),
    new Response(JSON.stringify({ detail: "Not ready" }), {
      status: 503,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    }),
    new Response("<html>Space building</html>", {
      status: 200,
      headers: {
        "content-type": "text/html",
        "cache-control": "public, max-age=60",
      },
    }),
    new Response(new Uint8Array(), {
      status: 200,
      headers: {
        "content-type": "video/MP2T",
        "cache-control": "public, max-age=60",
      },
    }),
  ];
  for (const resp of badResponses) {
    answer = () => resp;
    const out = await send(partTsPath);
    assert.equal(out.status, resp.status);
    assert.equal(out.headers.get("cache-control"), "no-store");
  }
  assert.equal(stored.size, 0);

  // Unreachable Space omits x-edge-cache so browser falls back directly.
  answer = () => Promise.reject(new Error("origin down"));
  const offline = await send(partTsPath);
  assert.equal(offline.status, 502);
  assert.equal(stateOf(offline), null);
  assert.equal(offline.headers.get("cache-control"), "no-store");
});
