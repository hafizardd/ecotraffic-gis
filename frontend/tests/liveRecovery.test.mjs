import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createStallTracker,
  hlsRetryDelayMs,
  isPictureStuck,
  nextFallbackCount,
} from "../src/utils/liveRecovery.ts";

process.env.NEXT_PUBLIC_API_URL = "https://api.example";
const { watchHlsRecovery } = await import("../src/services/hlsRecovery.ts");

const originalFetch = globalThis.fetch;
const originalDocument = globalThis.document;
let stop;
beforeEach(() => {
  globalThis.document = { hidden: false };
});
afterEach(() => {
  stop?.();
  globalThis.fetch = originalFetch;
});
after(() => {
  globalThis.document = originalDocument;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const playlist = (part) =>
  new Response(`#EXTM3U\n#EXTINF:2.000,\nparts/${part}.ts\n`);

/** Answers each playlist request with the next item, then repeats the last. */
function watchWith(answers) {
  const seen = { requests: 0, healthy: 0 };
  globalThis.fetch = async () => {
    const answer = answers[Math.min(seen.requests, answers.length - 1)];
    seen.requests += 1;
    return answer();
  };
  stop = watchHlsRecovery({
    cameraId: "cam",
    delayMs: 5,
    retryMs: 5,
    confirmMs: 5,
    onHealthy: () => {
      seen.healthy += 1;
    },
  });
  return seen;
}

test("one stall counts once until playback moves again", () => {
  const stalls = createStallTracker();
  for (let i = 0; i < 10; i += 1) {
    assert.equal(stalls.begin(i), false);
  }
  stalls.end();
  assert.equal(stalls.begin(1000), false);
});

test("five separate stalls inside the window trigger the fallback", () => {
  const stalls = createStallTracker();
  const results = [0, 5000, 10_000, 15_000, 20_000].map((at) => {
    const tooMany = stalls.begin(at);
    stalls.end();
    return tooMany;
  });
  assert.deepEqual(results, [false, false, false, false, true]);
});

test("long freezes trigger the fallback even when stalls are few", () => {
  const stalls = createStallTracker();
  // 9 frozen seconds out of every 40 is tolerated.
  for (let at = 0; at < 200_000; at += 1000) {
    if (at % 40_000 < 9000) {
      assert.equal(stalls.frozenSecond(at), false);
    }
  }
  stalls.reset();
  const results = Array.from({ length: 20 }, (_, i) =>
    stalls.frozenSecond(300_000 + i * 2000),
  );
  assert.equal(results.indexOf(true), 19);
});

test("old stalls expire and reset clears the history", () => {
  const stalls = createStallTracker();
  for (const at of [0, 10_000, 20_000, 30_000, 40_000, 50_000]) {
    assert.equal(stalls.begin(at), false);
    stalls.end();
  }
  stalls.reset();
  assert.equal(stalls.begin(50_001), false);
});

test("HLS retries back off, and a long healthy run starts over", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 9].map(hlsRetryDelayMs),
    [30_000, 60_000, 120_000, 240_000, 300_000, 300_000],
  );
  assert.equal(nextFallbackCount(2, 20_000), 3);
  assert.equal(nextFallbackCount(2, 600_000), 1);
});

test("recovery fires once when new parts are being published", async () => {
  const seen = watchWith([
    () => new Response(null, { status: 503 }),
    () => {
      throw new TypeError("offline");
    },
    () => playlist("a_1"),
    () => playlist("a_2"),
  ]);
  await sleep(150);
  assert.deepEqual(seen, { requests: 4, healthy: 1 });
});

test("a playlist that stopped moving is not healthy", async () => {
  const seen = watchWith([() => playlist("a_1")]);
  await sleep(100);
  assert.ok(seen.requests > 2);
  assert.equal(seen.healthy, 0);
});

test("a hidden tab does not poll, and stopping ends the checks", async () => {
  globalThis.document.hidden = true;
  const seen = watchWith([() => playlist("a_1"), () => playlist("a_2")]);
  await sleep(50);
  assert.equal(seen.requests, 0);
  stop();
  globalThis.document.hidden = false;
  await sleep(50);
  assert.deepEqual(seen, { requests: 0, healthy: 0 });
});

const ranges = (...pairs) => ({
  length: pairs.length,
  start: (i) => pairs[i][0],
  end: (i) => pairs[i][1],
});

test("a still picture is stuck only when the next video is loaded", () => {
  // Seen on the live site: 7 s loaded ahead, and no movement for 12 s.
  assert.equal(isPictureStuck(ranges([200, 218]), 211.1, 2000), true);
  assert.equal(isPictureStuck(ranges([200, 218]), 211.1, 1900), false);
  // Ran dry: a seek cannot help, only the next part can.
  assert.equal(isPictureStuck(ranges([562, 574]), 573.8, 9000), false);
  assert.equal(isPictureStuck(ranges(), 0, 9000), false);
  // The playhead is in a gap, which hls.js handles.
  assert.equal(isPictureStuck(ranges([0, 10], [12, 20]), 11, 9000), false);
  assert.equal(isPictureStuck(ranges([0, 10], [12, 20]), 13, 9000), true);
});
