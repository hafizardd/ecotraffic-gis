import { afterAll, beforeAll, expect, test } from "bun:test";

const originalApi = process.env.NEXT_PUBLIC_API_URL;
const originalFetch = globalThis.fetch;
let reply;

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example";
  globalThis.fetch = async () => reply();
});

afterAll(() => {
  process.env.NEXT_PUBLIC_API_URL = originalApi;
  globalThis.fetch = originalFetch;
});

const { fetchCameraSourceState } = await import("@/services/cameraSource");

test("reachable feed is online", async () => {
  reply = () => new Response("#EXTM3U");
  expect(await fetchCameraSourceState("cam")).toBe("online");
});

test("dead upstream feed is offline", async () => {
  reply = () =>
    Response.json(
      { detail: "Upstream stream unavailable for 'cam'." },
      { status: 503 },
    );
  expect(await fetchCameraSourceState("cam")).toBe("offline");
});

test("a backend outage says nothing about the camera", async () => {
  reply = () => new Response("<html>", { status: 503 });
  await expect(fetchCameraSourceState("cam")).rejects.toThrow("unknown");
});
