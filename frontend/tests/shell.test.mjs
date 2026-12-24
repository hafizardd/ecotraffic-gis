import test from "node:test";
import assert from "node:assert/strict";
import { common } from "../src/i18n/common.ts";
import {
  NAV_ITEMS,
  findNavItem,
  isNavActive,
  normalizePath,
} from "../src/components/Dashboard/navigation.ts";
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

test("navigation items expose routes, labels, and icons with accurate active matching", () => {
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.href),
    ["/", "/emissions", "/vehicles", "/history"],
  );
  for (const item of NAV_ITEMS) {
    assert.ok(item.icon, `${item.href} is missing an icon`);
    assert.ok(common.id[item.labelKey], `missing id label for ${item.href}`);
    assert.ok(common.en[item.labelKey], `missing en label for ${item.href}`);
  }
  assert.equal(normalizePath("/emissions/"), "/emissions");
  assert.equal(normalizePath("/"), "/");
  assert.equal(normalizePath(null), "/");
  assert.equal(isNavActive("/", "/"), true);
  assert.equal(isNavActive("/emissions", "/"), false);
  assert.equal(isNavActive("/emissions/", "/emissions"), true);
  assert.equal(isNavActive("/history", "/vehicles"), false);
  assert.equal(findNavItem("/vehicles").href, "/vehicles");
  assert.equal(findNavItem("/unknown").href, "/");
});
