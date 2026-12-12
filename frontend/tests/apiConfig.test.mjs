import test from "node:test";
import assert from "node:assert/strict";
import { deriveWsUrl, normalizeBaseUrl } from "../src/utils/apiConfig.ts";
import { resolveBasemapStyle } from "../src/utils/basemap.ts";

test("normalizeBaseUrl strips trailing slashes and rejects missing/undefined strings", () => {
    assert.equal(normalizeBaseUrl(undefined), "");
    assert.equal(normalizeBaseUrl(""), "");
    assert.equal(normalizeBaseUrl("undefined"), "");
    assert.equal(normalizeBaseUrl("null"), "");
    assert.equal(normalizeBaseUrl("https://api.example.com/"), "https://api.example.com");
    assert.equal(normalizeBaseUrl("  https://api.example.com/// "), "https://api.example.com");
});

test("deriveWsUrl uses explicit ws url or derives from http(s) api base", () => {
    assert.equal(deriveWsUrl(undefined, ""), "");
    assert.equal(deriveWsUrl("undefined", ""), "");
    assert.equal(deriveWsUrl(undefined, "https://api.example.com"), "wss://api.example.com");
    assert.equal(deriveWsUrl(undefined, "http://localhost:8080"), "ws://localhost:8080");
    assert.equal(deriveWsUrl("wss://ws.example.com/", "https://api.example.com"), "wss://ws.example.com");
});

test("resolveBasemapStyle returns keyless Carto styles and OpenFreeMap/Carto fallbacks", () => {
    assert.equal(
        resolveBasemapStyle("light"),
        "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
    );
    assert.equal(
        resolveBasemapStyle("dark"),
        "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
    );
    assert.equal(
        resolveBasemapStyle("light", true),
        "https://tiles.openfreemap.org/styles/liberty",
    );
    assert.equal(
        resolveBasemapStyle("dark", true),
        "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json",
    );
});
