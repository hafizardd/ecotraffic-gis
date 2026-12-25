import test from "node:test";
import assert from "node:assert/strict";
import { translate } from "../src/i18n/index.ts";
import { readMjpeg } from "../src/services/mjpeg.ts";
import { resolveFeedBadgeLabel } from "../src/utils/streamStatus.ts";

const encoder = new TextEncoder();
const part = (bytes) =>
  Buffer.concat([
    Buffer.from(
      `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${bytes.length}\r\n\r\n`,
    ),
    Buffer.from(bytes),
    Buffer.from("\r\n"),
  ]);

test("fragmented headers and binary frames are decoded exactly once in order", async () => {
  const expected = [
    [255, 216, 13, 10, 13, 10, 0, 255, 217],
    [1, 2, 3],
  ];
  const bytes = Buffer.concat(expected.map(part));
  for (const size of [1, 7, bytes.length]) {
    const frames = [];
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size) {
          controller.enqueue(bytes.subarray(i, i + size));
        }
        controller.close();
      },
    });
    await assert.rejects(
      readMjpeg(stream, async (frame) => {
        frames.push([...frame]);
      }),
      /ended/,
    );
    assert.deepEqual(frames, expected);
    assert.equal(stream.locked, false);
  }
});

test("truncated frame is never displayed", async () => {
  let rendered = false;
  const bytes = part([1, 2, 3]);
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(bytes.subarray(0, bytes.length - 3));
      c.close();
    },
  });
  await assert.rejects(
    readMjpeg(stream, async () => {
      rendered = true;
    }),
    /ended/,
  );
  assert.equal(rendered, false);
});

test("invalid size cancels the stream without allocating an unbounded frame", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(
        encoder.encode("--frame\r\nContent-Length: 9999999999\r\n\r\n"),
      );
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    readMjpeg(stream, async () => {}),
    /Invalid/,
  );
  assert.equal(cancelled, true);
});

test("decoder failure cancels the connection", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(part([1]));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    readMjpeg(stream, async () => {
      throw new Error("decode");
    }),
    /decode/,
  );
  assert.equal(cancelled, true);
});

test("frame identity and server age survive fragmented multipart headers", async () => {
  const bytes = encoder.encode(
    "--frame\r\nContent-Length: 1\r\nX-Frame-Id: 123.45\r\nX-Frame-Age-Ms: 42000\r\n\r\nx",
  );
  const stream = new ReadableStream({
    start(c) {
      for (const b of bytes) {
        c.enqueue(new Uint8Array([b]));
      }
      c.close();
    },
  });
  let metadata;
  await assert.rejects(
    readMjpeg(stream, async (_, value) => {
      metadata = value;
    }),
    /ended/,
  );
  assert.deepEqual(metadata, { id: "123.45", ageMs: 42000 });
});

test("feed badge shows honest filming delay next to Live in both languages", () => {
  for (const [lang, expected] of [
    [
      "id",
      {
        fresh: "Langsung",
        delayedLive: "Langsung · tertunda 24 dtk",
        stalled: "Tertunda 8 dtk",
        stalledNoGap: "Tertunda",
        paused: "Dijeda",
        offline: "Terputus",
        connecting: "Menghubungkan",
      },
    ],
    [
      "en",
      {
        fresh: "Live",
        delayedLive: "Live · 24s delay",
        stalled: "Delayed 8s",
        stalledNoGap: "Delayed",
        paused: "Paused",
        offline: "Offline",
        connecting: "Connecting",
      },
    ],
  ]) {
    const t = (key, vars) => translate(lang, key, vars);
    assert.equal(
      resolveFeedBadgeLabel(false, "streaming", 0, 0, t),
      expected.fresh,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "streaming", 0, 1, t),
      expected.fresh,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "streaming", 0, 24, t),
      expected.delayedLive,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "delayed", 8, 24, t),
      expected.stalled,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "delayed", 0, 24, t),
      expected.stalledNoGap,
    );
    assert.equal(
      resolveFeedBadgeLabel(true, "streaming", 0, 24, t),
      expected.paused,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "error", 0, 24, t),
      expected.offline,
    );
    assert.equal(
      resolveFeedBadgeLabel(false, "loading", 0, 0, t),
      expected.connecting,
    );
  }
});
