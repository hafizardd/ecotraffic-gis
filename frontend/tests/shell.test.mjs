import test from "node:test";
import assert from "node:assert/strict";
import { common } from "../src/i18n/common.ts";
import {
  requestBangJoOpen,
  subscribeBangJoOpen,
} from "../src/utils/selectionStore.ts";

test("Bang Jo open bus notifies subscribers and unsubscribes cleanly", () => {
  let calls = 0;
  const unsubscribe = subscribeBangJoOpen(() => {
    calls += 1;
  });
  requestBangJoOpen();
  requestBangJoOpen();
  assert.equal(calls, 2);
  unsubscribe();
  requestBangJoOpen();
  assert.equal(calls, 2);
});

test("common shell and live copy never surfaces internal identifiers", () => {
  const forbidden = [
    "atcs_" + "balaikota_timur",
    "SEG-" + "0137",
    "CAM-" + "0137",
    "Kamera " + "01",
    "12 " + "fps",
    "Purwa" + "rupa",
    "Pratin" + "jau",
  ];
  for (const lang of ["id", "en"]) {
    const copy = Object.values(common[lang]).join("\n");
    for (const term of forbidden) {
      assert.equal(copy.includes(term), false, `${lang} copy contains ${term}`);
    }
  }
});
