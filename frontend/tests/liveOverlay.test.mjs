import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  computeContainRect,
  extractPartIdFromUrl,
  interpolateBoxes,
  occupancyChanged,
  parseHlsPlaylistParts,
  resolveLiveVideoMode,
  resolvePartByEpoch,
} from "../src/utils/liveOverlay.ts";

process.env.NEXT_PUBLIC_API_URL = "https://api.example";
const { fetchLiveHlsBoxes, probeLiveHlsOrigin } =
  await import("../src/services/hls.ts");

test("resolveLiveVideoMode defaults to HLS and honors MJPEG override", () => {
  assert.equal(resolveLiveVideoMode(undefined), "hls");
  assert.equal(resolveLiveVideoMode("hls"), "hls");
  assert.equal(resolveLiveVideoMode("MJPEG"), "mjpeg");
  assert.equal(resolveLiveVideoMode("  mjpeg  "), "mjpeg");
});

test("extractPartIdFromUrl and parseHlsPlaylistParts handle relative and absolute URIs", () => {
  assert.equal(extractPartIdFromUrl("parts/abc123_000042.ts"), "abc123_000042");
  assert.equal(
    extractPartIdFromUrl(
      "https://api.example/api/cameras/cam/hls/parts/abc123_000042.ts?v=1",
    ),
    "abc123_000042",
  );
  assert.equal(extractPartIdFromUrl("parts/bad.name.ts"), null);

  const playlist = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-MEDIA-SEQUENCE:10",
    "#EXT-X-PROGRAM-DATE-TIME:2026-12-25T08:00:00.000Z",
    "#EXTINF:2.000,",
    "parts/gen1_000010.ts",
    "#EXT-X-PROGRAM-DATE-TIME:2026-12-25T08:00:02.000Z",
    "#EXTINF:2.001,",
    "parts/gen1_000011.ts",
  ].join("\n");

  const parsed = parseHlsPlaylistParts(playlist);
  assert.deepEqual(parsed, [
    {
      partId: "gen1_000010",
      duration: 2,
      filmedAtMs: Date.parse("2026-12-25T08:00:00.000Z"),
    },
    {
      partId: "gen1_000011",
      duration: 2.001,
      filmedAtMs: Date.parse("2026-12-25T08:00:02.000Z"),
    },
  ]);
});

test("computeContainRect centers letterboxed and pillarboxed video cleanly", () => {
  assert.deepEqual(computeContainRect(1600, 900, 1920, 1080), {
    x: 0,
    y: 0,
    width: 1600,
    height: 900,
  });
  // Tall mobile viewport -> letterboxed vertically.
  assert.deepEqual(computeContainRect(800, 800, 1600, 800), {
    x: 0,
    y: 200,
    width: 800,
    height: 400,
  });
  // Ultrawide fullscreen monitor -> pillarboxed horizontally.
  assert.deepEqual(computeContainRect(2560, 1080, 1920, 1080), {
    x: 320,
    y: 0,
    width: 1920,
    height: 1080,
  });
});

test("interpolateBoxes smoothly tracks moving vehicles across frames and part seams", () => {
  const frames = [
    {
      t: 0.0,
      occupancy: { car: 1, motorcycle: 0, bus: 0, truck: 0 },
      boxes: [
        {
          id: 7,
          cls: "car",
          conf: 0.8,
          x1: 0.1,
          y1: 0.2,
          x2: 0.2,
          y2: 0.3,
          inside_roi: true,
        },
      ],
    },
    {
      t: 0.16,
      occupancy: { car: 1, motorcycle: 1, bus: 0, truck: 0 },
      boxes: [
        {
          id: 7,
          cls: "car",
          conf: 0.9,
          x1: 0.18,
          y1: 0.24,
          x2: 0.28,
          y2: 0.34,
          inside_roi: true,
        },
        {
          id: 9,
          cls: "motorcycle",
          conf: 0.7,
          x1: 0.5,
          y1: 0.5,
          x2: 0.54,
          y2: 0.58,
          inside_roi: true,
        },
      ],
    },
  ];

  // Midpoint at t=0.08 interpolates track #7 halfway and holds entering #9 within 0.12s.
  const mid = interpolateBoxes(frames, 0.08);
  assert.equal(mid.boxes.length, 2);
  const car = mid.boxes.find((b) => b.id === 7);
  assert.ok(car);
  assert.ok(Math.abs(car.x1 - 0.14) < 1e-6);
  assert.ok(Math.abs(car.y1 - 0.22) < 1e-6);
  assert.ok(Math.abs(car.x2 - 0.24) < 1e-6);
  assert.deepEqual(mid.occupancy, { car: 1, motorcycle: 1, bus: 0, truck: 0 });

  // Across a 2-second part boundary, prevLastFrame bridges t=0 smoothly.
  const prevLastFrame = {
    t: 1.92,
    occupancy: { car: 1, motorcycle: 0, bus: 0, truck: 0 },
    boxes: [
      {
        id: 7,
        cls: "car",
        conf: 0.8,
        x1: 0.02,
        y1: 0.16,
        x2: 0.12,
        y2: 0.26,
        inside_roi: true,
      },
    ],
  };
  const seam = interpolateBoxes([{ ...frames[0], t: 0.08 }], 0.0, {
    prevLastFrame,
    prevPartDuration: 2.0,
  });
  assert.equal(seam.boxes.length, 1);
  assert.ok(Math.abs(seam.boxes[0].x1 - 0.06) < 1e-6);
});

test("resolvePartByEpoch locates the right part and local offset for Safari native HLS", () => {
  const parts = [
    {
      part_id: "g_000001",
      seq: 1,
      camera_id: "cam",
      pts_start: 100,
      duration: 2.0,
      filmed_at: 1000.0,
      discontinuity: false,
      width: 1920,
      height: 1080,
      roi: null,
      frames: [],
    },
    {
      part_id: "g_000002",
      seq: 2,
      camera_id: "cam",
      pts_start: 102,
      duration: 2.0,
      filmed_at: 1002.0,
      discontinuity: false,
      width: 1920,
      height: 1080,
      roi: null,
      frames: [],
    },
  ];
  const hit = resolvePartByEpoch(parts, 1_002_650);
  assert.ok(hit);
  assert.equal(hit.part.part_id, "g_000002");
  assert.ok(Math.abs(hit.localTime - 0.65) < 1e-6);
  assert.equal(resolvePartByEpoch(parts, 1_020_000), null);
  assert.equal(
    occupancyChanged(
      { car: 1, motorcycle: 2, bus: 0, truck: 0 },
      { car: 1, motorcycle: 2, bus: 0, truck: 0 },
    ),
    false,
  );
  assert.equal(
    occupancyChanged(
      { car: 1, motorcycle: 2, bus: 0, truck: 0 },
      { car: 2, motorcycle: 2, bus: 0, truck: 0 },
    ),
    true,
  );
});

let requestedUrls;
let edgeHeaderPresent;

beforeEach(() => {
  process.env.NEXT_PUBLIC_EDGE_CACHE = "true";
  requestedUrls = [];
  edgeHeaderPresent = true;
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    const isEdge = String(url).startsWith("/") && edgeHeaderPresent;
    if (String(url).endsWith(".m3u8")) {
      return new Response("#EXTM3U\nparts/g_000001.ts\n", {
        status: 200,
        headers: {
          "content-type": "application/vnd.apple.mpegurl",
          ...(isEdge ? { "x-edge-cache": "HIT" } : {}),
        },
      });
    }
    return Response.json(
      { part_id: "g_000001", frames: [] },
      { headers: isEdge ? { "x-edge-cache": "HIT" } : {} },
    );
  };
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_EDGE_CACHE;
});

test("HLS probe and box fetches use the Cloudflare Worker edge cache and fall back to origin", async () => {
  const edgeProbe = await probeLiveHlsOrigin("atcs_balaikota_timur");
  assert.equal(edgeProbe.available, true);
  assert.equal(edgeProbe.origin, "");
  assert.equal(
    edgeProbe.playlistUrl,
    "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8",
  );
  const edgeBoxes = await fetchLiveHlsBoxes(
    "",
    "atcs_balaikota_timur",
    "g_000001",
  );
  assert.equal(edgeBoxes?.part_id, "g_000001");
  assert.deepEqual(requestedUrls, [
    "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8",
    "/api/cameras/atcs_balaikota_timur/hls/parts/g_000001.json",
  ]);

  // When the Worker omits x-edge-cache (quota exceeded), fall back directly to Space.
  requestedUrls = [];
  edgeHeaderPresent = false;
  const fallbackProbe = await probeLiveHlsOrigin("atcs_balaikota_timur");
  assert.equal(fallbackProbe.available, true);
  assert.equal(fallbackProbe.origin, "https://api.example");
  assert.deepEqual(requestedUrls, [
    "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8",
    "https://api.example/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8",
  ]);
});
