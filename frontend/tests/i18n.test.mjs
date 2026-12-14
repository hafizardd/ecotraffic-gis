import test from "node:test";
import assert from "node:assert/strict";
import { common } from "../src/i18n/common.ts";
import { analytics } from "../src/i18n/analytics.ts";
import { chat } from "../src/i18n/chat.ts";
import { isLanguage, isTheme, interpolate, resolveLanguage, resolveTheme } from "../src/i18n/preferences.ts";
import { EMPTY_VALUE, formatG, formatKg, formatLocalizedNumber, formatTimeWib } from "../src/i18n/format.ts";

test("Indonesian and English dictionaries cover the same keys with copy", () => {
    const idKeys = Object.keys(common.id).sort();
    const enKeys = Object.keys(common.en).sort();
    assert.deepEqual(enKeys, idKeys);
    for (const lang of ["id", "en"]) {
        for (const [key, value] of Object.entries(common[lang])) {
            assert.equal(typeof value, "string", `${lang}.${key}`);
            assert.ok(value.trim().length > 0, `${lang}.${key} is empty`);
        }
    }
});

test("analytics and chat dictionaries start as empty stubs for 50b", () => {
    assert.deepEqual(analytics, { id: {}, en: {} });
    assert.deepEqual(chat, { id: {}, en: {} });
});

test("shell and live keys are present in both languages", () => {
    for (const key of ["nav.live", "nav.emisi", "nav.kendaraan", "nav.riwayat", "view.live.title", "live.veh.title", "live.emis.title", "live.roll.title", "map.title", "feed.roiTag"]) {
        assert.ok(key in common.id, `missing id key ${key}`);
        assert.ok(key in common.en, `missing en key ${key}`);
    }
    assert.equal(common.id["camera.name"], "Simpang Balaikota");
    assert.equal(common.id["camera.road"], "Jalan Kenari");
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
    assert.equal(interpolate("Diperbarui {t} WIB", { t: "12.06" }), "Diperbarui 12.06 WIB");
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
