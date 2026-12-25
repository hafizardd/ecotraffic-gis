import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { translate } from "../src/i18n/index.ts";
import { fetchBangJoReply } from "../src/services/api.ts";
import {
  BangJoRequestError,
  formatBangJoError,
} from "../src/utils/bangjoError.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

process.env.NEXT_PUBLIC_API_URL = "https://api.example";

test("rate-limit short wait, long wait, and generic error show the right copy in both languages", () => {
  const shortError = new BangJoRequestError("busy", 429, 20);
  const boundaryShortError = new BangJoRequestError("busy", 429, 120);
  const longError = new BangJoRequestError("daily limit", 429, 3600);
  const unknownWaitError = new BangJoRequestError("busy", 429, null);
  const upstreamError = new BangJoRequestError("upstream failed", 502, null);

  for (const [lang, expected] of [
    [
      "id",
      {
        short: "Bang Jo sedang sibuk, coba lagi dalam 20 detik.",
        boundary: "Bang Jo sedang sibuk, coba lagi dalam 120 detik.",
        long: "Bang Jo telah mencapai batas penggunaan, coba lagi nanti.",
        generic: "Bang Jo tidak dapat memuat jawaban.",
        timeout: "Bang Jo terlalu lama menjawab. Coba kirim ulang.",
        unavailable: "Layanan Bang Jo sedang tidak tersedia.",
      },
    ],
    [
      "en",
      {
        short: "Bang Jo is busy, try again in 20 seconds.",
        boundary: "Bang Jo is busy, try again in 120 seconds.",
        long: "Bang Jo has reached its limit, try again later.",
        generic: "Bang Jo could not load an answer.",
        timeout: "Bang Jo took too long to answer. Try sending it again.",
        unavailable: "The Bang Jo service is unavailable right now.",
      },
    ],
  ]) {
    const t = (key, vars) => translate(lang, key, vars);

    assert.equal(formatBangJoError(shortError, false, t), expected.short);
    assert.equal(
      formatBangJoError(boundaryShortError, false, t),
      expected.boundary,
    );
    assert.equal(formatBangJoError(longError, false, t), expected.long);
    assert.equal(formatBangJoError(unknownWaitError, false, t), expected.long);
    assert.equal(formatBangJoError(upstreamError, false, t), expected.generic);
    assert.equal(
      formatBangJoError(new Error("network"), false, t),
      expected.generic,
    );
    assert.equal(formatBangJoError(shortError, true, t), expected.timeout);
    assert.equal(
      formatBangJoError("unexpected", false, t),
      expected.unavailable,
    );
  }
});

test("fetchBangJoReply reads retry_after_seconds from body on 429 and falls back to header", async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        detail: "Bang Jo sedang sibuk",
        retry_after_seconds: 20,
      }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      },
    );

  await assert.rejects(
    () => fetchBangJoReply("halo", [], "id"),
    (error) => {
      assert.ok(error instanceof BangJoRequestError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterSeconds, 20);
      return true;
    },
  );

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ detail: "Bang Jo sedang sibuk" }), {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": "45",
      },
    });

  await assert.rejects(
    () => fetchBangJoReply("halo", [], "en"),
    (error) => {
      assert.ok(error instanceof BangJoRequestError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterSeconds, 45);
      return true;
    },
  );
});

test("fetchBangJoReply handles missing wait on 429 and keeps 502 as generic error", async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        detail: "Bang Jo sedang sibuk",
        retry_after_seconds: null,
      }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      },
    );

  await assert.rejects(
    () => fetchBangJoReply("halo", [], "id"),
    (error) => {
      assert.ok(error instanceof BangJoRequestError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterSeconds, null);
      return true;
    },
  );

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ detail: "Provider error" }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });

  await assert.rejects(
    () => fetchBangJoReply("halo", [], "en"),
    (error) => {
      assert.ok(error instanceof BangJoRequestError);
      assert.equal(error.status, 502);
      assert.equal(error.retryAfterSeconds, null);
      return true;
    },
  );
});
