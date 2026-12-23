import test from "node:test";
import assert from "node:assert/strict";
import {
  MODE_VISIBILITY,
  MAP_MODES,
  isMapMode,
} from "../src/constants/mapColors.ts";

test("the single map mode exposes the live CCTV and segment layers", () => {
  assert.deepEqual(MODE_VISIBILITY.traffic, { cameras: true, segments: true });
});

test("mode list and guard stay in sync with the combined view", () => {
  assert.deepEqual(
    MAP_MODES.map((mode) => mode.key),
    ["traffic"],
  );
  assert.equal(isMapMode("traffic"), true);
  assert.equal(isMapMode("potential"), false);
  assert.equal(isMapMode("bus"), false);
  assert.equal(isMapMode("nope"), false);
  assert.equal(isMapMode(null), false);
});
