# EcoTraffic GIS — Single-CCTV Design System

Status: design contract for issue **#49**; implementation reference for sub-issue **#6/6**.  
Source of truth: [`docs/mockups/index.html`](mockups/index.html) (interactive, self-contained) and this document.

The mockup is the visual reference. This document is the implementation specification: tokens, component behavior, typography, status semantics, accessibility rules, and the mapping to the current `frontend/src` components.

---

## 1. Product frame (fixed)

| Item | Value |
|---|---|
| Place | Simpang Balaikota · Jalan Kenari |
| Name | Simpang Balaikota |
| Road | Jalan Kenari |
| Time zone | WIB · UTC+7 |
| Navigable views | Live Monitor · Emisi & Tren · Kendaraan · Riwayat |
| Assistant | Bang Jo, docked panel opened from the header button |
| Vehicle classes | Mobil (car) · Motor (motorcycle) · Bus · Truk (truck) |
| Pollutants | CO₂ · CO · NOx · TSP · SO₂ · HC · CH₄ · N₂O |
| Time ranges | Terbaru · 1j · 3j · 12j · 24j · Kustom |
| Not in scope | Settings page, corridor/segment pickers, multi-camera ranking, map-led navigation |

Visual copy rules for the mockup:

- Use human place names only: **Simpang Balaikota** and **Jalan Kenari**.
- Do not show camera or segment codes, coordinates, technical status codes, frame-rate counters, or engineering identifiers.
- No numbered nav/section labels, no decorative chips/badges, no uppercase micro-labels.
- No prototype/preview panel in the sidebar; review states are opened with query parameters.

Data semantics that must stay visible:

- Live vehicle tiles are **vehicles counted in the latest image**, not hourly volume. The UI must say so.
- Flow, composition, and VKT are **hourly aggregates** from periodic camera counts.
- VKT = flow × segment length (0.3494 km), shown as `km/jam` (rate), not a distance total.
- Emission values are **mass rates**: `g/min` and `kg/jam` for each pollutant. CO₂ is the headline, but all eight are present.
- A live image and an aggregate can have different freshness. Do not present stale aggregates as live values.

Recommended direction: **Option C — dual theme**. Dark is the default for low-light/control-room use; light is the daytime civic view selected via the header toggle. Theme follows `prefers-color-scheme` on first visit and is then user-owned.

---

## 2. Visual direction

### Dark — refined control room

Mineral teal/ink surfaces, fine contours, emerald live accents, sky-blue selection, amber warnings. The feed is the brightest object on the page; UI chrome stays restrained so CCTV legibility wins. Card radii stay small (8px) and shadows are used only for floating surfaces (chat, toast, sidebar drawer). The faint plotter grid on the canvas is a cartographic cue, not decoration.

### Light — civic editorial

Warm paper canvas, near-white content sheets, ink text, hairline rules, and a serif display face for page titles. Emerald is reserved for live/good data and primary data marks; primary buttons use ink so the product reads civic, not "SaaS green". The map becomes a warm schematic. This is deliberately not an inverted dark theme: the display font, primary button, elevation, and density all change.

### Direction guardrails

- No purple gradients, glassmorphism, neon glows, giant radii, or floating blob illustrations.
- No generic SaaS copy ("Welcome back", "Supercharge", "All systems operational").
- One accent per surface. Data color is meaningful, never decorative.
- Feed chrome is theme-invariant dark so overlays stay legible over any image.
- Every view uses the same card, button, table, and chart primitives.
- Copy reads as a civic place dashboard: human place names, sentence-case labels, no code IDs, no numbered kickers, no decorative pill chips, no eyebrow uppercase, no prototype badges.

---

## 3. Tokens

Canonical implementation names should stay close to the existing `globals.css` tokens. The mockup uses short aliases (`--line`, `--text`) for brevity; map them back to the existing names in production (`--contour`, `--text-primary`).

### 3.1 Surfaces and chrome

| Token | Dark | Light | Use |
|---|---|---|---|
| `--canvas` | `#091a22` | `#f1efe8` | App canvas / page background |
| `--shell` | `#0d222b` | `#fbfaf6` | Sidebar, header, chat shell |
| `--surface` | `#122b35` | `#fffdf9` | Cards, table rows |
| `--surface-raised` | `#183742` | `#f7f5ee` | Controls, hover, skeleton |
| `--surface-hover` | `#1c404b` | `#f1eee4` | Hover row/control |
| `--surface-sunken` | `#0b2029` | `#eae7dc` | Table header, inset tracks, secondary surfaces |
| `--contour` (`--line`) | `#2b4650` | `#dcd8cc` | Hairline borders |
| `--contour-strong` (`--line-strong`) | `#45616a` | `#b9b4a5` | Strong borders, table headers |
| `--text-primary` (`--text`) | `#f2f7f5` | `#1a262a` | Primary text |
| `--text-secondary` (`--text-2`) | `#b8c8cc` | `#4b5a5e` | Body/secondary |
| `--text-muted` (`--muted`) | `#9dafb5` | `#566467` | Metadata; light value is 4.97:1 on `--surface-sunken` and 6.05:1 on `--surface` |
| `--page-grid` | `rgba(69,97,106,.075)` | `rgba(26,38,42,.021)` | Canvas plotter/baseline grid |

### 3.2 Brand, state, focus

| Token | Dark | Light | Use |
|---|---|---|---|
| `--brand` | `#22c55e` | `#0f7a44` | Live, primary data, active nav |
| `--brand-strong` | `#4ade80` | `#0b5f35` | Brand text on soft backgrounds |
| `--brand-soft` | `rgba(34,197,94,.12)` | `rgba(15,122,68,.09)` | Active nav, live badge, good delta |
| `--selection` | `#38bdf8` | `#0b6e8a` | Focus rings, selection, links |
| `--selection-soft` | `rgba(56,189,248,.12)` | `rgba(11,110,138,.10)` | Selected row, crosshair |
| `--accent` | `#f5a524` | `#a45f00` | Peak/warning data, amber emphasis |
| `--warn` / `--warn-soft` | `#f5a524` / `.12` | `#8f6100` / `.10` | Connecting/delayed |
| `--danger` / `--danger-soft` | `#ef4444` / `.12` | `#b3261e` / `.08` | Offline/error/negative emission change |
| `--primary` | `#22c55e` | `#1a262a` | Primary button fill |
| `--on-primary` | `#04180c` | `#fffdf9` | Primary button text |

Positive emission deltas are red; negative deltas are emerald. The sign is always printed (`+3,2%`, `-1,8%`); color is never the only signal. The light `--muted` value is 4.97:1 on `--surface-sunken` and 6.05:1 on `--surface`.

### 3.3 Pollutant and vehicle data colors

Use the existing `EMISSION_DEFINITIONS` fields. Prefer `var(--c-*)` in chart/JSX so the theme swap does not require recomputing series. The current app already exposes `--tsp`, `--nox`, etc.; add `--c-*`/`--v-*` as aliases or rename consistently.

| Pollutant | Field (`g/min` / `kg/h`) | Dark | Light |
|---|---|---|---|
| CO₂ | `total_co2_g_per_min` / `total_co2_kg_per_hr` | `#22c55e` | `#15803d` |
| CO | `total_co_g_per_min` / `total_co_kg_per_hr` | `#f05252` | `#b3372d` |
| NOx | `total_nox_g_per_min` / `total_nox_kg_per_hr` | `#f5a524` | `#a56400` |
| TSP | `total_tsp_g_per_min` / `total_tsp_kg_per_hr` | `#38bdf8` | `#0f7c99` |
| SO₂ | `total_so2_g_per_min` / `total_so2_kg_per_hr` | `#fb7185` | `#b13c55` |
| HC | `total_hc_g_per_min` / `total_hc_kg_per_hr` | `#a78bfa` | `#6b5bb0` |
| CH₄ | `total_ch4_g_per_min` / `total_ch4_kg_per_hr` | `#4c8dff` | `#245cb8` |
| N₂O | `total_n2o_g_per_min` / `total_n2o_kg_per_hr` | `#e879f9` | `#963d9b` |

| Class | Field prefix | Dark | Light |
|---|---|---|---|
| Mobil / Car | `car` | `#38bdf8` | `#0f7c99` |
| Motor / Motorcycle | `motorcycle` | `#22c55e` | `#15803d` |
| Bus | `bus` | `#f5a524` | `#a56400` |
| Truk / Truck | `truck` | `#f05252` | `#b3372d` |

Soft variants are the same hue at 9–13% alpha, used for icon tiles and card rules only. Never use a data color as a large card fill except the CO₂ headline, which uses `--c-co2-soft`.

### 3.4 Status badges

| Status | Dot | Badge | Copy | When |
|---|---|---|---|---|
| Live | `--brand`, pulse 2.4s | `--brand-soft` | `Langsung` / `Live` | Image age < 5s |
| Connecting | `--warn`, pulse 1s | `--warn-soft` | `Menghubungkan` / `Connecting` | Initial connection or first image pending |
| Delayed | `--warn`, static | `--warn-soft` | `Tertunda 8 dtk` / `Delayed 8s` | 5s ≤ image age ≤ 30s |
| Offline | `--danger`, static | `--danger-soft` | `Terputus` / `Offline` | No image > 30s, or feed error |

Always show the last-update line beside the badge: `Diperbarui 12.06 WIB` / `Updated 12:06 WIB` (no separate frame-rate counter). The badge is `role="status"` with `aria-live="polite"`; do not announce every clock tick. In production, distinguish feed freshness from aggregate freshness (an inline analytics notice is better than turning the whole header red).

### 3.5 Map and media chrome

The map is context, not navigation. The mock uses an inline schematic so it stays self-contained.

| Token | Dark | Light |
|---|---|---|
| `--map-bg` | `#0b1e26` | `#f0ece2` |
| `--map-block` / `--map-block-2` | `#12303a` / `#173a44` | `#e2ddd0` / `#d8d2c2` |
| `--map-park` / `--map-tree` | `#153d2d` / `#1d4b38` | `#dce6d3` / `#c2d4b6` |
| `--map-road-fill` / `--map-casing` | `#224650` / `#3a606b` | `#fffdf8` / `#bdb5a3` |
| `--map-label` | `#a3b8bd` | `#4e6266` |
| `--chart-grid` | `#2b4650` | `#c9c3b4` |

Media chrome is theme-invariant: scrim `rgba(2,9,12,.72)`, overlay badge `rgba(4,14,18,.78)`, text `#f5fbf8`, muted `rgba(245,251,248,.66)`, overlay accent `#7dd3fc`, live dot `#4ade80`, offline `#f87171`. The monitored area is dashed sky; detection boxes are 1px sky with dark labels. Never tint the image itself to match the theme. Overlay copy uses human wording: `Area pantau: jalur selatan` / `Monitored area: southbound lane`, `Gambar 12.06.00 WIB` / `Image 12:06:00 WIB`.

### 3.6 Typography

| Token | Dark | Light |
|---|---|---|
| `--font-display` | `"Bahnschrift", "Space Grotesk", "Aptos Display", "Segoe UI", sans-serif` | `"Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, serif` |
| `--font-ui` / `--font-data` | `"Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` | same |
| `--font-code` | `"Cascadia Mono", "Consolas", "SFMono-Regular", ui-monospace, monospace` | same |

The light serif display is a deliberate civic/editorial signal; card titles, controls, data, and chat remain UI sans. Data numerals use `font-variant-numeric: tabular-nums`; never use the display face for telemetry values.

| Role | Size / line | Weight |
|---|---|---|
| Page title | `clamp(27px, 2.35vw, 33px)` / 1.08 | 650 dark, 600 light |
| View header title | 16px / 1.2 | 650 |
| State title | 18px / 1.2 | 650 |
| Card / feed title | 12.5–13px / 1.3 | 650 |
| Camera name | 12px / 1.3 | 650 |
| Body / meta | 12–13px / 1.5 | 400–550 |
| Chat message | 11px / 1.55 | 400 |
| Table | 10px; header 8px, sentence case | 400 / 750 |
| Micro-label | 8–9.5px, sentence case, tracking `.02em` | 700 |
| Chart axis | 9px | 400 |
| Numeric KPI | 23–34px, tabular | 650 |
| Button / control | 9–11px | 600–750 |

Do not use `text-transform: uppercase` anywhere. Titles stay as written ("Live Monitor", "Emisi & Tren"); labels, table headers, vehicle names, pollutant names, KPI labels, chat labels, status and footer copy use normal sentence case with restrained tracking. Keep functional labels at 9px or above; dense desktop table headers may use 8–8.5px when the values themselves are larger and the table scrolls inside its card. The map labels may stay smaller. Keep the existing section-title scale in `Analytics` components but align the weight and tracking with this table.

### 3.7 Space, shape, elevation

- Base unit: **4px**. Common gaps: 4, 8, 10, 12, 14, 16, 24.
- Page padding: 24px desktop, 14px phone. Sidebar 224px. Chat panel 402px.
- Card radius **8px**, control radius **6px**, status badge radius **4px**. Never pill cards; only status dots are round. Decorative pill chips are not used; counts and metadata beside titles are plain muted text (`.meta-plain`).
- Borders are **1px** hairlines, not 2px frames. The feed uses its own thin chrome.
- Control height: 34px desktop, 36px phone, 44px for primary mobile actions.
- Shadows only for floating surfaces: dark `0 14px 36px rgba(1,9,13,.30)`; light `0 1px 2px rgba(26,38,42,.04), 0 8px 24px rgba(26,38,42,.045)`. No glow.
- Icons: 24 viewBox, 1.8 stroke, currentColor; 13–18px in UI, 22–28px in chat/brand. Bang Jo uses the spiral/leaf mark, not a generic sparkle.

### 3.8 Breakpoints

| Breakpoint | Behavior |
|---|---|
| ≥1281px | 1440 target: 224px rail, feed + 320px+ rail, 4-col pollutant cards, 4-col vehicle KPIs |
| ≤1280px | Pollutant cards stay 4-col; chart/comp spacing compresses |
| ≤1180px | Live grid becomes one column; rail becomes 3 columns; chart cards full width |
| ≤1020px | Sidebar becomes a drawer; content full width; header keeps toggles |
| ≤900px | Pollutant cards 2-col; vehicle KPIs 2-col; composition/peak stack |
| ≤760px | Header wraps to two rows; camera identity on row 2; feed meta 2×2; map stacks; toolbar wraps; chat full width; content bottom padding 86px |
| ≤620px | Page title 24px; pollutant cards 2-col; vehicle KPIs 2-col; hide extra detection labels; hide secondary feed location; 44px touch controls |

Tables never widen the page: keep `.table-scroll` with an internal horizontal scroll and a minimum table width (~740px). Verified at 1440×1000 and 390×844 with no document-level horizontal overflow.

---

## 4. Theme and language behavior

### Boot and persistence

Keys: **`ecotraffic.theme`** (`dark` | `light`) and **`ecotraffic.lang`** (`id` | `en`). The mockup uses these same keys.

1. Read the URL overrides first (`?theme=`, `?lang=`) — review only, not persisted.
2. Else read the stored key.
3. Theme fallback: `prefers-color-scheme: light` → light, otherwise dark.
4. Language fallback: **Indonesian** (do not infer from the browser locale).
5. Apply `data-theme` and `lang` to `<html>` in an inline head script **before first paint** to avoid a flash.
6. On user toggle: update the DOM, persist the key, update `aria-pressed` and the accessible label. A system-theme change only applies while no stored theme exists.

Implementation notes: put the boot script in the Next root layout `<head>`; add `suppressHydrationWarning` to `<html>`; set `color-scheme` per theme. Do not store a preference when only a review URL overrides it.

### Language scope

- All copy, labels, placeholder text, ARIA labels, chart axis labels, number/date formats, units, CSV headers, CSV filename, and Bang Jo answers switch.
- Invariants: human place names `Simpang Balaikota` and `Jalan Kenari`, pollutant chemical labels (CO₂, CO, NOx, TSP, SO₂, HC, CH₄, N₂O). No camera slugs, segment codes, or coordinates are shown.
- The language toggle is independent of theme. Changing language must not re-fetch telemetry; re-render only.
- Bang Jo must answer in the selected language. The backend prompt/context must include the language, and stored conversation messages must be re-rendered in the current language for canned/suggested text (free-typed user text stays as typed).

### Locale formatting

| Item | Indonesian | English |
|---|---|---|
| Decimal / thousands | `80,7` / `1.284` | `80.7` / `1,284` |
| Time | `12.06.08` | `12:06:08` |
| Date | `14 Des 2026` | `14 Dec 2026` |
| Flow unit | `kend/jam` | `veh/h` |
| Mass unit | `kg/jam` | `kg/h` |
| Speed / VKT | `km/jam` | `km/h` |
| Latency | `dtk` | `s` |
| Invariant | `g/min` | `g/min` |

Use `Intl.NumberFormat`/`Intl.DateTimeFormat`, not manual string replacement. Keep at most 1 decimal for percentages, 1 for KPI flow, 1 for CO₂ kg/h, 2–3 for trace pollutants. Do not force trailing zeros.

---

## 5. Status, freshness, and honest states

The mock exposes review states through query parameters (`?state=live|loading|empty|error`), not through a sidebar panel. Production must implement the same content treatments, with `Delayed` added from the freshness rule.

| State | Feed | Data panels | Copy / action |
|---|---|---|---|
| Live | Latest image, overlays | Current values | Normal; no banner |
| Loading | Connecting overlay, spinner, previous image dimmed | Skeletons, dashes, `aria-busy` | "Menyinkronkan umpan kamera"; no fake values |
| Empty | Image live, monitored area visible, detections hidden, "no vehicles in monitored area" message | No zero-filled cards; an explicit empty explanation and a "expand to 24h" action | "Gambar terpantau, tanpa deteksi" |
| Delayed | Latest image with age; overlays optional | Values dimmed / timestamped; no "current" claim | "Tertunda 8 dtk"; refresh action |
| Error | Latest image retained, offline scrim, plain human error explanation (no diagnostic code) | Error card, retry, export/delete disabled | "Umpan kamera terputus"; no stale values as current |

Rules:

- Do not render `0` for a missing observation. Use an em dash and a reason. Zeros are valid only when the camera truly counted zero.
- Keep the last image visible during an outage, clearly labelled with its age.
- Exports and destructive actions are disabled while the history source is unavailable.
- The empty/error states must not silently fall back to another camera or segment.
- State panels include a recovery action (`Tampilkan data terakhir` / `Coba lagi`); no developer state switcher ships in the UI.

---

## 6. Components and layout

### Shell

- **Sidebar (224px)**: brand ("EcoTraffic GIS" + "Simpang Balaikota"), active camera card (Simpang Balaikota, Jalan Kenari), 4 nav items with icons only (no numbered keys), no review-state tray and no prototype note. Mobile: fixed drawer with scrim, close button, Escape, focus return.
- **Header (64px)**: current view title and sentence-case eyebrow; camera identity ("Simpang Balaikota") + status badge ("Langsung"/"Live") + `· Diperbarui 12.06 WIB`; theme and language toggles; Bang Jo trigger. Mobile: two rows; camera identity moves below the title; labels hide, ARIA labels remain.
- **Content**: page intro (sentence-case eyebrow, display title, 12–13px human meta line; no context chips), then view sections. Footer: plain place line (`Simpang Balaikota · Jalan Kenari`) and time-zone line (`Waktu Indonesia Barat · 12.06 WIB`). No prototype notes or build tags.

### Live Monitor

1. **Hero feed card** — overlay/pause/fullscreen controls only (no camera code or slug in the feed header). 16:9. Top-left live badge, top-right controls, bottom image time and road direction. Overlays: dashed sky monitored-area polygon labelled `Area pantau: jalur selatan`, sky detection boxes with class dot/name/confidence, bottom-left `Gambar 12.06.00 WIB`, cluster-safe labels. The live badge is emerald; connecting amber; offline red. Paused dims the image and shows `Dijeda`.
2. **Metric strip** — flow, speed, occupancy, latency; 4 cells; 2×2 on phone. Values are dashes outside Live.
3. **Location context** — compact schematic map that fills the card width, with one pin, road highlight, `SIMPANG BALAIKOTA` / `JL. KENARI` / `YOGYAKARTA` labels, north arrow, scale bar; no camera/segment codes and no metadata column. Card title `Konteks lokasi`, meta `Simpang Balaikota · Jalan Kenari`. Production: reuse the app's basemap at a fixed camera location, theme-aware, no controls/legend.
4. **Right rail** — detected vehicles (2×2 tiles with counts and plain-text count beside the title, "gambar terakhir, bukan volume per jam" / "last image, not hourly volume" note; no percentage-of-frame sub-line); current emissions (CO₂ headline + seven-row table with g/min and kg/h); rolling CO₂ chart (30 min, 2.5-min samples, average/peak). On ≤1180 the rail becomes 3 columns below the feed.

### Time range (shared by Emisi and Kendaraan)

Terbaru / 1j / 3j / 12j / 24j / Kustom. `Kustom` opens an anchored popover with start/end `datetime-local` inputs, an apply action, and an inline validation message (end after start, maximum 31 days). After apply, show the selected window as plain muted text next to the range bar and keep the range group's selected state on `Kustom`. The mockup shows the applied-sample text (`Hari ini · 08.00–12.06`) rather than the full picker. Changing the range refetches analytics and re-renders charts; it never changes the camera or segment.

### Emisi & Tren

- Page meta: short human line ("Delapan polutan di Jalan Kenari"); no folio chips.
- Range toolbar: Terbaru / 1j / 3j / 12j / 24j / Kustom + WIB + refresh.
- Eight pollutant cards: color dot, label, delta vs previous hour, g/min headline, kg/jam secondary. CO₂ is the visually featured card; do not hide the other seven.
- Trend card: preset group **Utama**, **Gas rumah kaca**, **Semua**; eight series toggle buttons (plain controls, not pill chips); auto log scale when the current value ratio exceeds 30; scale and window shown as plain muted text; measure band (resolution, series points, samples, estimated).
- Composition card: linear mass band + two-column exact list with kg/h and share. Explain that the linear band makes trace pollutants thin; CO₂ is ~96.5% of mass.
- Peak card: highest hourly CO₂ window, value, % above 24h mean, 24 mini bars with the peak highlighted, peak flow. No top-corridor content.

### Kendaraan

- Page meta: short human line ("Arus, VKT, dan komposisi kendaraan di Jalan Kenari"); no folio chips.
- Range toolbar.
- Two headline KPI cards: total flow (`kend/jam`) and total VKT (`km/jam`), compared with the 06:00–21:00 mean. No segment-code or segment-length chips on the KPI headers.
- Four class cards: flow, VKT, share. Use class color as a 2px inset rule, not a large fill.
- Composition card: stacked flow bar + list per class; no unit chip.
- Share card: donut (56r, 15 stroke, small gaps) with center total and accessible legend.
- Hourly trend: stacked bars 06:00–21:00, four classes, y grid, class-colored segments, `<title>` per bar; method note.
- No per-segment ranking table.

### Riwayat

- Page meta: short human line ("Catatan per jam di Jalan Kenari"); no folio chips.
- Filter buttons: Hari ini / 7 hari / 30 hari / Kustom; active applied-window shown as plain muted text; CSV export and bulk delete in the toolbar.
- Table card title: "Catatan per jam" (not "Ledger"), with sortable columns Waktu, Arus, Komposisi (mini stacked bar + four numbers), VKT, CO₂, Total emisi. Sort Waktu/Arus/CO₂ with `aria-sort`; page size 8; count `1–8 dari 168 baris`.
- Row selection with a labelled checkbox; select-all with indeterminate; delete button shows the count; deletions use an undo toast (5s) and never hide the previous count. Export uses the filtered set, not only the visible page.
- Single-camera only: no camera/segment column, no cross-segment totals. CSV filename uses the human place name (`ecotraffic-simpang-balaikota-…`).

### Bang Jo

- Opened from the header Bang Jo button (no floating FAB); docked 402px panel on desktop (no backdrop; page remains visible), full-width sheet on mobile with a backdrop. Header: spiral mark, name, "Asisten Simpang Balaikota", close. Context line is plain text: "Simpang Balaikota · Jalan Kenari". Quick questions (plain text buttons) above the composer. Messages: assistant surface, user emerald-soft, 11px, figures row for the summary, source line (`Sumber: agregat 1 jam · Simpang Balaikota`), composer with Enter to send / Shift+Enter newline, note that figures follow the data on screen.
- Answers cite the selected window and place, separate observation from inference, and respond in the selected language. Do not answer for other cameras or corridors.

---

## 7. Chart specification

Implementation should reuse Recharts and `components/charts/theme.tsx`, using CSS variables for colors. The mockup uses inline SVG only to stay dependency-free.

- Canvas: transparent; no chart borders. Grid: 1px dashed `2 5` in `--chart-grid`; horizontal only for line charts; 5 ticks.
- Axes: 9px `--muted`; no axis lines; x labels thinned (3–5 on phone, 5–6 desktop) with the first/last aligned inside.
- Line: 2px, round caps, no dots except the last point (3px ring in the series color); area fill 9% for single-series rolling charts.
- Tooltip: surface-sunken, 1px strong contour, 4px radius, 9px type, label + colored row + tabular value + unit. Tooltip is supplementary; the accessible name/summary must stand alone.
- Log scale: only when needed (current max/min ratio > 30); show a visible `Skala log` plain muted label; ensure no zeros; use 10^k ticks. Presets:
  - Utama: CO, NOx, TSP, HC (linear).
  - Gas rumah kaca: CO₂, CH₄, N₂O (log).
  - Semua: all eight (log).
- Series toggles: always show all eight; unselected are 45% opacity; selected use surface-raised. Preset buttons are a separate segmented control.
- Bar chart: stacked, 4px gaps, 1px separators in surface color, no 3D; y ticks 0/25/50/75/100%; per-bar `<title>` includes hour + each class.
- Donut: 168×168, radius 56, stroke 15, 2px gaps, center total + unit; the legend list is the accessible source of truth.
- Peak spark bars: 24 one-per-hour bars, 8–50px, active bar amber, title per bar, axis labels 00/06/12/18/23.
- Empty: chart frame with a one-line explanation and a relevant action (e.g., expand to 24h). Loading: skeleton with the same height; never leave an empty white hole. Error: inline retry, not a toast only.
- Charts are `role="img"` with `aria-label` and `<title>/<desc>`; table/composition lists provide the exact numbers. Do not make chart tooltips the only path to data.

---

## 8. Interaction and accessibility

- Visible focus: 2px solid `--selection`, offset 2px, on every interactive element. Do not suppress the outline.
- Skip link to `#main-content`; `main` receives focus after navigation if you use client-side view switching.
- Nav buttons use `aria-current="page"`; toggle groups use `<button aria-pressed>` in a labelled group; theme/lang labels remain when text labels are visually hidden.
- Sidebar drawer: `role="dialog"`/`aria-modal` on mobile, focus moves to close, Escape closes, focus returns to the menu trigger; background scroll locked.
- Chat: `role="dialog"`, `aria-modal=false` desktop / `true` mobile, `inert` + `aria-hidden` when closed; focus moves to close; Escape closes; focus returns to the trigger; `aria-live="polite"` log; Enter sends, Shift+Enter newline.
- Tables: `<caption>`, `scope="col"`, `aria-sort` on sortable headers, labelled row checkboxes, indeterminate select-all, focusable sort buttons, internal horizontal scroll on small screens.
- Charts: accessible name + summary; values duplicated in lists; no color-only encoding; series labels always visible in the legend.
- Status: dot + text, `role="status"`, polite live region; do not announce each second. Do not encode stale data as live.
- Reduced motion: pulse/shimmer disabled under `prefers-reduced-motion`; do not autoplay the feed or animate chart entrances on refetch.
- Touch: at least 44×44px for primary mobile actions; 36px minimum for compact controls; no hover-only actions.
- Contrast: light `--muted` tuned to 4.5:1; data colors are semantic, verify any new color. Do not use color alone for class/status.
- Error/empty/loading states must be keyboard reachable, have a heading, a reason, and a recovery action. Avoid `role="alert"` for routine refreshes.
- Motion: 140–220ms ease-out for panel/tab changes; no looping decoration except the live/connecting status dot. Disable all of it under reduced motion.

---

## 9. Component inventory → existing frontend

| Mock surface | Existing file(s) | Implementation action |
|---|---|---|
| App shell, grid, view switching | `Dashboard/DashboardShell.tsx`, `app/layout.tsx`, `app/page.tsx` | Reduce to 4 views; remove map-first layout; mount theme/lang provider; keep `BrowserTelemetry` only if it serves camera status |
| Sidebar + camera context | `Dashboard/Sidebar.tsx` | Remove map/segment nav assumptions and numbered keys; add plain camera card (Simpang Balaikota, Jalan Kenari); keep collapse; add drawer behavior |
| Header / camera identity / status / toggles | `Dashboard/TopHeader.tsx`, `Panel/VideoFeed.tsx` | New camera identity, stream badge ("Langsung"/"Live"), `Diperbarui 12.06 WIB` line, `ThemeToggle`, `LanguageToggle`, Bang Jo trigger; keep 1s clock but not for every status announcement |
| Live feed, monitored area, pause/fullscreen | `Panel/VideoFeed.tsx`, `services/mjpeg.ts`, `Panel/SegmentPanel.tsx` | Hero 16:9 feed; overlay layer; pause/fullscreen; status overlays; remove camera picker/segment selection and camera codes |
| Live vehicle tiles | `Panel/VehicleCount.tsx` | 2×2 class tiles with counts only; keep the "gambar terakhir, not hourly volume" note; format via locale |
| Current 8 pollutants | `Panel/EmissionStats.tsx`, `constants/emissions.ts` | CO₂ headline + 7-row table with g/min + kg/h; keep all eight; map definition colors to `--c-*` |
| Rolling emission chart | `Panel/EmissionChart.tsx` | One CO₂ 30-min rolling line; fixed 2.5-min samples; average/peak; no eight-series toggle in the rail (move to Emisi) |
| Location context map | `Map/MapView.tsx`, `Map/MapControlDeck.tsx`, `Map/MapLegend.tsx`, `utils/basemap.ts`, `constants/mapColors.ts` | Replace multi-camera map view with a compact single-pin context; remove controls/legend/segment selection; add light basemap/tokens or keep the schematic |
| Emisi & Tren page | `Pages/EmisiTrenPage.tsx`, `Analytics/AnalyticsFilters.tsx`, `Analytics/SeriesToggles.tsx` | Time range only; 8 cards; presets/log; composition/peak; remove corridor ranking/filters |
| Kendaraan page | `Pages/KendaraanPage.tsx` | Keep KPIs/composition/share/hourly; remove per-segment ranking; range bar; VKT definition |
| Riwayat page | `Pages/RiwayatPage.tsx`, `Analytics/HistoryTable.tsx`, `HistoryPagination.tsx`, `HistoryFilterDrawer.tsx`, `EmissionExport.tsx`, `EmissionBulkDelete.tsx` | Single camera; sortable columns; 8-row pages; localized CSV; bulk delete with undo/confirm; disable actions outside Live |
| Analytics measure band | `Analytics/AnalyticsMeasureBand.tsx` | Reuse; set resolution/points/samples/estimated for the single camera and selected range |
| Bang Jo | `Chatbot/BangJoWidget.tsx`, `BangJoPanel.tsx`, `BangJoMessage.tsx`, `BangJoComposer.tsx`, `BangJoQuickQuestions.tsx`, `BangJoSuggestedQuestions.tsx`, `hooks/useBangJoChat.ts`, `utils/bangjoSuggestedQuestions.ts` | Docked panel; camera context; single-camera quick questions; language-aware prompts/answers; source line; no corridor prompts |
| UI primitives | `ui/SectionTitle.tsx`, `Skeleton.tsx`, `Drawer.tsx`, `Select.tsx`, `MarkdownText.tsx` | Keep; apply tokens/radii/typography; add `ThemeToggle`, `LanguageToggle`, `StreamStatusBadge`, `RangeBar`, `PollutantSnapshot`, `LocationContext` |
| Retire for this app | `Dashboard/GlobalCounter.tsx`, `Panel/SegmentPanel.tsx`, `Panel/SidePanel.tsx`, `Map/MapControlDeck.tsx`, `Map/MapLegend.tsx`, map-led navigation | Remove from the single-camera route; keep code out of the bundle if possible |

New component files (suggested): `components/Camera/CameraIdentity.tsx`, `StreamStatusBadge.tsx`, `LiveFeedOverlay.tsx`, `LocationContext.tsx`; `components/Controls/ThemeToggle.tsx`, `LanguageToggle.tsx`, `RangeBar.tsx`; `components/Emission/PollutantSnapshot.tsx`, `PeakWindowCard.tsx`; `components/History/HistoryToolbar.tsx`; `context/PreferencesContext.tsx`; `i18n/dictionary.ts`.

Existing Tailwind v4 classes already reference CSS variables (`bg-(--surface)`, `text-(--muted)`); adding light values in `globals.css` will theme most components without touch-ups. The exceptions are hardcoded colors in `EMISSION_DEFINITIONS`, `KendaraanPage` vehicle colors, MapLibre styles, and chart tooltips.

---

## 10. Copy and content rules

- Default language Indonesian; English is a peer, not a translation afterthought. Use the same information order and density.
- Tone: factual, civic, terse. Name the object and the window. Avoid marketing adjectives and "AI magic" language.
- Use human place names only ("Simpang Balaikota", "Jalan Kenari"); never surface camera slugs, segment codes, coordinates, protocol errors, retry counters, or frame-rate numbers. No uppercase micro-labels and no decorative chips.
- Percent deltas carry a sign and a comparison label; do not print a delta without saying "vs jam lalu" / "vs previous hour" in the accessible text or adjacent metadata.
- Never print "N/A" for a field that is still computing; use a dash and a state reason. Never print zero for absent data.
- Bang Jo: answer with figure + window + place; separate observation from inference; if data is unavailable, say so and point to the state.
- CSV header and filename are localized; numbers use dot decimals in CSV for machine use, while the UI uses locale formatting.
- "VKT" stays as the term; the English subtitle may say "vehicle-kilometres per hour". Explain the segment length once.

---

## 11. Reviewing the mockup

Open `docs/mockups/index.html` directly (no server, no network). There is no prototype state panel; review states are opened with query parameters (`?state=loading`, `?state=empty`, `?state=error`), and recovery buttons inside the state panels return to live data.

Recommended review matrix:

| View | Dark | Light | Notes |
|---|---|---|---|
| Live Monitor | ✓ default | ✓ | Check feed legibility, monitored area, 8 pollutants, rolling chart, full-width map |
| Emisi & Tren | ✓ | ✓ | Check range, presets, log scale, composition, peak |
| Kendaraan | ✓ | ✓ | Check total + class KPIs, composition/share, hourly bars |
| Riwayat | ✓ | ✓ | Sort columns, paginate, select, bulk delete/undo, CSV |
| Bang Jo | ✓ | ✓ | Open via header button; switch ID/EN while open; quick questions |
| States | ✓ | ✓ | Loading, empty, error on Live and one analysis view |
| Mobile | ✓ 390×844 | ✓ | Sidebar drawer, stacked cards, 2×2 feed meta, chat sheet |

Review URLs (mock only, not persisted): `?theme=light&lang=en&view=emisi&state=empty&chat=1&range=24h`. Supported: `theme=dark|light`, `lang=id|en`, `view=live|emisi|kendaraan|riwayat`, `state=live|loading|empty|error`, `chat=1`, `range=newest|1h|3h|12h|24h|custom`.

State URLs for review:

- `index.html?state=loading` — connecting badge, syncing overlay, skeletons, dashes, export/delete disabled.
- `index.html?state=empty` — image live, no detections, empty explanation and recovery action.
- `index.html?state=error` — offline badge, last image retained, plain explanation, retry action.

Known mock limitations:

- Data is static sample data anchored at **14 Dec 2026 12:06 WIB**; the image timestamp is 12:06:00 and the CCTV image is embedded as a data URI.
- `Kustom` applies a sample 08:00–12:06 window and shows the applied-window text; a production date-time picker is specified above but not built.
- Bang Jo is canned; no model or vector search call is made.
- CSV export builds the correct current-filter blob (169 lines in the default 7-day view) and triggers a download; headless browsers may block the actual save. Verify in a normal browser.
- The location map is a schematic, not a tile service; production should use the existing basemap with a single fixed camera.
- The mockup's charts are inline SVG; production should use Recharts with the same tokens and access rules.
- The state query parameters are a review aid, not shipping UI.

Acceptance mapping:

- Interactive mockups for the shell, 4 views, and Bang Jo: `docs/mockups/index.html`.
- Theme direction and layout hierarchy: both themes share one component tree; dark control-room and light civic editorial are explicit tokens in §2–3.
- Tokens, component specs, persistence, accessibility, and responsive rules: §3–10.
- Real eight pollutants and four classes: §1, §3.3; no invented PM2.5/PM10/VOC.
