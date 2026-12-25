import test from "node:test";
import assert from "node:assert/strict";
import { common } from "../src/i18n/common.ts";
import { analytics } from "../src/i18n/analytics.ts";
import { chat } from "../src/i18n/chat.ts";
import {
  isLanguage,
  isTheme,
  interpolate,
  resolveLanguage,
  resolveTheme,
} from "../src/i18n/preferences.ts";
import {
  EMPTY_VALUE,
  formatBucketLabel,
  formatChartTick,
  formatDateWib,
  formatG,
  formatKg,
  formatLocalizedNumber,
  formatSharePercent,
  formatSignedPercent,
  formatTimeWib,
  formatWindowRangeWib,
  stripInternalIds,
} from "../src/i18n/format.ts";

function assertParity(dictionary, name) {
  const idKeys = Object.keys(dictionary.id).sort();
  const enKeys = Object.keys(dictionary.en).sort();
  assert.deepEqual(enKeys, idKeys, `${name} key parity`);
  for (const lang of ["id", "en"]) {
    for (const [key, value] of Object.entries(dictionary[lang])) {
      assert.equal(typeof value, "string", `${name}.${lang}.${key}`);
      assert.ok(value.trim().length > 0, `${name}.${lang}.${key} is empty`);
    }
  }
}

test("Indonesian and English dictionaries cover the same keys with copy", () => {
  assertParity(common, "common");
  assertParity(analytics, "analytics");
  assertParity(chat, "chat");
});

test("shell and live keys are present in both languages", () => {
  for (const key of [
    "nav.live",
    "nav.emisi",
    "nav.kendaraan",
    "nav.riwayat",
    "view.live.title",
    "live.veh.title",
    "live.emis.title",
    "live.roll.title",
    "map.title",
    "feed.roiTag",
  ]) {
    assert.ok(key in common.id, `missing id key ${key}`);
    assert.ok(key in common.en, `missing en key ${key}`);
  }
  assert.equal(common.id["camera.name"], "Simpang Balaikota");
  assert.equal(common.id["camera.road"], "Jalan Kenari");
  assert.match(common.id["live.roll.title"], /CO₂eq/);
  assert.match(common.en["live.roll.title"], /CO₂eq/);
});

test("analytics and chat copy cover both languages without stale scope terms", () => {
  const forbidden = [
    "atcs_" + "balaikota_timur",
    "SEG-" + "0137",
    "CAM-" + "0137",
    "koridor",
    "AHP",
    "halte",
    "View Timur",
  ];
  for (const dictionary of [analytics, chat]) {
    for (const lang of ["id", "en"]) {
      const copy = Object.values(dictionary[lang]).join("\n");
      for (const term of forbidden) {
        assert.equal(
          copy.toLowerCase().includes(term.toLowerCase()),
          false,
          `${lang} copy contains ${term}`,
        );
      }
    }
  }
  for (const key of [
    "range.label",
    "emisi.trend.title",
    "emisi.comp.title",
    "emisi.peak.title",
    "veh.totalFlow",
    "history.title",
    "history.emptyFilteredTitle",
    "export.confirmTitle",
    "export.confirmBody",
    "export.tooLarge",
    "table.time",
  ]) {
    assert.ok(
      key in analytics.id && key in analytics.en,
      `missing analytics key ${key}`,
    );
  }
  for (const key of [
    "chat.sub",
    "chat.questions.about",
    "chat.error.unavailable",
  ]) {
    assert.ok(key in chat.id && key in chat.en, `missing chat key ${key}`);
  }
});

test("theme resolution prefers URL, then stored, then OS; language defaults to Indonesian", () => {
  assert.equal(resolveTheme("light", "dark", false), "light");
  assert.equal(resolveTheme(null, "light", false), "light");
  assert.equal(resolveTheme(null, null, true), "light");
  assert.equal(resolveTheme("invalid", null, false), "dark");
  assert.equal(resolveLanguage("en", "id"), "en");
  assert.equal(resolveLanguage(null, "en"), "en");
  assert.equal(resolveLanguage(null, null), "id");
  assert.equal(resolveLanguage("fr", "nope"), "id");
  assert.equal(isTheme("dark"), true);
  assert.equal(isTheme("system"), false);
  assert.equal(isLanguage("id"), true);
  assert.equal(isLanguage("en"), true);
  assert.equal(isLanguage("fr"), false);
});

test("interpolation replaces known variables and keeps unknown placeholders", () => {
  assert.equal(
    interpolate("Diperbarui {t} WIB", { t: "12.06" }),
    "Diperbarui 12.06 WIB",
  );
  assert.equal(interpolate("{a} and {b}", { a: 1 }), "1 and {b}");
  assert.equal(interpolate("plain"), "plain");
});

test("locale number and WIB time formatting switch with language", () => {
  assert.equal(formatLocalizedNumber(1284.2, "id", 1), "1.284,2");
  assert.equal(formatLocalizedNumber(1284.2, "en", 1), "1,284.2");
  assert.equal(formatLocalizedNumber(null, "id"), EMPTY_VALUE);
  assert.equal(formatG(1345, "id"), "1.345");
  assert.equal(formatG(2.14, "en"), "2.14");
  assert.equal(formatKg(80.7, "id"), "80,7");
  assert.equal(formatKg(80.7, "en"), "80.7");
  assert.equal(formatTimeWib("2026-12-14T05:06:08Z", "id", true), "12.06.08");
  assert.equal(formatTimeWib("2026-12-14T05:06:08Z", "en", true), "12:06:08");
  assert.equal(formatTimeWib("2026-12-14T05:06:08Z", "en"), "12:06");
  assert.equal(formatTimeWib("invalid", "id"), null);
});

test("analytics date, percentage, bucket, and range helpers format per language", () => {
  assert.equal(formatDateWib("2026-12-14T05:06:08Z", "id"), "14 Des 2026");
  assert.equal(formatDateWib("2026-12-14T05:06:08Z", "en"), "14 Dec 2026");
  assert.equal(formatDateWib(null, "id"), EMPTY_VALUE);
  assert.equal(
    formatWindowRangeWib("2026-12-14T01:00:00Z", "2026-12-14T05:06:00Z", "id"),
    "14 Des · 08.00–12.06",
  );
  assert.equal(
    formatWindowRangeWib("2026-12-14T01:00:00Z", "2026-12-14T05:06:00Z", "en"),
    "14 Dec · 08:00–12:06",
  );
  assert.equal(
    formatWindowRangeWib("2026-12-13T01:00:00Z", "2026-12-14T05:06:00Z", "en"),
    "13 Dec 2026 08:00 – 14 Dec 2026 12:06",
  );
  assert.equal(formatSignedPercent(3.2, "id"), "+3,2%");
  assert.equal(formatSignedPercent(-1.8, "en"), "-1.8%");
  assert.equal(formatSignedPercent(0, "en"), "0%");
  assert.equal(formatSignedPercent(null, "id"), EMPTY_VALUE);
  assert.equal(formatSharePercent(0.965, "id"), "96,5%");
  assert.equal(formatSharePercent(0.965, "en"), "96.5%");
  assert.equal(formatSharePercent(0.0004, "en"), "<0.1%");
  assert.equal(formatSharePercent(null, "en"), EMPTY_VALUE);
  assert.equal(formatBucketLabel("5m", "id"), "5 mnt");
  assert.equal(formatBucketLabel("5m", "en"), "5 min");
  assert.equal(formatBucketLabel("1h", "id"), "1 jam");
  assert.equal(formatBucketLabel("1h", "en"), "1 hour");
  assert.equal(formatBucketLabel("2h", "en"), "2 hours");
  assert.match(
    formatChartTick(
      "2026-09-10T12:30:00.000Z",
      "en",
      "2026-09-08T00:00:00.000Z",
      "2026-09-12T00:00:00.000Z",
    ),
    /10\s+Sep/,
  );
  assert.equal(
    formatChartTick(
      "2026-09-10T12:30:00.000Z",
      "id",
      "2026-09-10T00:00:00.000Z",
      "2026-09-10T23:00:00.000Z",
    ),
    "19.30",
  );
});

test("backend context labels drop internal camera and segment codes", () => {
  assert.equal(stripInternalIds("Jalan Kenari (SEG-0137)"), "Jalan Kenari");
  assert.equal(stripInternalIds("Ringkasan atcs_balaikota_timur"), "Ringkasan");
  assert.equal(stripInternalIds("Jalan Kenari"), "Jalan Kenari");
  assert.equal(stripInternalIds("CAM-0137"), "");
});
