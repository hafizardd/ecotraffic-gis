# EcoTraffic GIS — single-CCTV UI mockups

> Superseded. This is the look before the December 2026 redesign. The current contract is [`docs/design-system.md`](../design-system.md).

Interactive design artifact for issue **#49**. Self-contained: one HTML file, inline CSS/JS, embedded CCTV frame. No build step, no server, no network calls.

## Open it

Double-click `index.html` or open it in a browser:

```text
docs/mockups/index.html
```

The CCTV frame is embedded as a base64 data URI, so the HTML previews standalone. `assets/cctv-frame.jpg` is the optimized source frame (1152×648, ~134 KB) kept for provenance.

## What to review

The app shell, four views, Bang Jo, both themes, both languages, and honest loading/empty/error treatments. The design is the cleaned first control-room mockup: human place names only (Simpang Balaikota, Jalan Kenari), no code IDs, no numbered labels, no decorative chips, no uppercase micro-labels, no prototype panel.

### Theme / language / views

- Header, top right: **sun/moon** theme toggle and **ID/EN** language toggle. Both persist after you toggle (`ecotraffic.theme`, `ecotraffic.lang`). First visit: theme follows `prefers-color-scheme`, language is Indonesian.
- Sidebar: **Live Monitor**, **Emisi & Tren**, **Kendaraan**, **Riwayat**. Bang Jo is the assistant button in the header, not a fifth nav item.
- Review both themes on every view — they share components but not surface values or the display face.
- Switch **ID → EN** with Bang Jo open to confirm the greeting, sample answer, quick questions, units, dates, and chart ticks all change.

### Views

1. **Live Monitor** — annotated CCTV feed (monitored area, detection boxes, pause, fullscreen), latest-image vehicle counts, current eight-pollutant snapshot (g/min + kg/jam), 30-minute rolling CO₂ chart, full-width location map pinned to Simpang Balaikota / Jalan Kenari.
2. **Emisi & Tren** — Terbaru/1j/3j/12j/24j/Kustom, eight pollutant cards with deltas, multi-pollutant chart with **Utama / Gas rumah kaca / Semua** presets (auto log scale for mixed magnitudes), mass composition, 24-hour peak window.
3. **Kendaraan** — total flow and VKT, per-class flow/VKT/share, composition bar, share donut, hourly stacked trend. No multi-segment ranking table.
4. **Riwayat** — single-camera hourly table; sort Waktu/Arus/CO₂, filter today/7/30 days, paginate, select rows, bulk delete with undo, export CSV. The CSV header/filename follow the selected language.
5. **Bang Jo** — docked chat with quick questions (plain text buttons), message bubbles, a source line, and a composer (Enter sends, Shift+Enter adds a line). Answers follow the selected language.

### States

There is no prototype-state panel in the sidebar. Open review states with URL query parameters:

- **Live** — default, populated data.
- **`?state=loading`** — connecting badge, syncing overlay, skeletons, dashes, export/delete disabled.
- **`?state=empty`** — stream live but no detections; no zero-filled emissions; recovery actions.
- **`?state=error`** — offline badge, last image retained, plain human explanation, retry; stale values are not presented as current.

State URLs are a review aid, not shipping UI.

## Review URLs (mock only)

Query parameters are useful for screenshots and side-by-side comparison. They override initial state and are not persisted.

```text
index.html?theme=light&lang=en&view=emisi
index.html?state=empty&view=live
index.html?chat=1&lang=en
index.html?view=kendaraan&range=24h
```

Supported:

- `theme=dark|light`
- `lang=id|en`
- `view=live|emisi|kendaraan|riwayat`
- `state=live|loading|empty|error`
- `chat=1`
- `range=newest|1h|3h|12h|24h|custom`

## Sample data

All figures are internally consistent and anchored to **14 Dec 2026, 12:06 WIB** (the CCTV frame is 12:06:00). Not live API data.

- Place: Simpang Balaikota, Jalan Kenari (human names only).
- Latest-image counts: 2 Mobil, 8 Motor, 0 Bus, 1 Truk (11 vehicles) — an image snapshot, not hourly flow.
- Hourly flow: 1.284 kendaraan/jam; Mobil 612, Motor 498, Bus 58, Truk 116.
- Total VKT: 448,6 km/jam (flow × 0.3494 km segment length).
- CO₂: 1.345 g/min = 80,7 kg/jam.
- Eight pollutants: CO₂, CO, NOx, TSP, SO₂, HC, CH₄, N₂O. The issue's PM2.5/PM10/VOC wording maps to TSP/HC in the real data model.
- 24-hour peak: yesterday 17:00–18:00, 96,7 kg/jam CO₂.
- History table: 168 rows for the default 7-day filter; 720 rows for 30 days.

## Files

| File | Purpose |
|---|---|
| `index.html` | The complete interactive mockup (inline CSS/JS, embedded CCTV frame) |
| `assets/cctv-frame.jpg` | Optimized source frame (not required by the HTML) |
| `../design-system.md` | Implementation spec: tokens, typography, status, components, accessibility, persistence, responsive rules |

## Known limitations

- Sample data is static; there is no backend, socket, MJPEG stream, or model call.
- `Kustom` shows an applied 08:00–12:06 sample window rather than a date-time picker. The production picker behavior is specified in `../design-system.md`.
- Bang Jo is canned and does not call the RAG service.
- CSV export builds the correct blob and triggers a browser download; headless browsers may block the actual file save. Test in a normal browser.
- The location map is a self-contained schematic; production should use the existing basemap with a single fixed camera marker.
- Charts are inline SVG for zero dependencies; production should use Recharts with the same tokens and accessible labels.
- The state query parameters (`?state=`) are for review only.
