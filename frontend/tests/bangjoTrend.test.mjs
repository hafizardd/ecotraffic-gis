import assert from "node:assert/strict";
import test from "node:test";
import {
  stripTextCharts,
  trendSeriesFor,
} from "../src/utils/bangjoConversations.ts";

test("charts follow-ups that leave the pollutant to the answer", () => {
  assert.deepEqual(trendSeriesFor("buat grafiknya", "Puncak CO₂ siang."), [
    "co2",
  ]);
  assert.deepEqual(trendSeriesFor("Tren emisi hari ini?", "Naik."), ["co2eq"]);
  assert.equal(trendSeriesFor("buat grafiknya", "Tidak ada data."), undefined);
});

test("does not chart emissions for a traffic question", () => {
  assert.equal(
    trendSeriesFor("grafik volume kendaraan", "Volume naik, CO₂ juga."),
    undefined,
  );
  assert.equal(trendSeriesFor("berapa CO2 sekarang?", "CO₂ 10."), undefined);
});

test("drops a chart drawn with characters and its lead-in", () => {
  const chart = "```\nCO₂ ^\n| 6000 ─────•──\n+--------> jam\n```";
  assert.equal(
    stripTextCharts(
      `Tabel di atas.\n\nGrafik ASCII sederhana:\n${chart}\n\nPuncak siang.`,
    ),
    "Tabel di atas.\n\nPuncak siang.",
  );
});

test("keeps tables and other fenced text", () => {
  const table = "| Jam | CO₂ |\n|---|---|\n| 17:00 | 5781 |";
  const text = `Data:\n\`\`\`\n${table}\n\`\`\``;
  assert.equal(stripTextCharts(text), text);
  assert.equal(stripTextCharts(table), table);
  const formula = "Rumus:\n```\nemisi = volume x faktor\n```";
  assert.equal(stripTextCharts(formula), formula);
});
