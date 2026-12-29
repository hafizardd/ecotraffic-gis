# EcoTraffic GIS design system

This is the design contract for `frontend/`. The visual language follows mistral.ai and docs.mistral.ai, read from the live pages on 23 December 2026. We use its colours, spacing and structure, never its logo, name or typeface.

Tokens live in [`frontend/src/app/globals.css`](../frontend/src/app/globals.css). Components are shadcn on the UI SDK base, in `frontend/src/components/ui`. [`docs/mockups/`](mockups/index.html) shows the previous look and is kept only for history.

---

## 1. Product frame (fixed)

| Item | Value |
|---|---|
| Place | Simpang Balaikota · Jalan Kenari |
| Name | Simpang Balaikota |
| Road | Jalan Kenari |
| Time zone | WIB · UTC+7 |
| Navigable views | Live Monitor · Emisi & Tren · Kendaraan · Riwayat |
| Assistant | Bang Jo, full-screen chat opened from the header button or Ctrl+K, can dock to the side |
| Vehicle classes | Mobil (car) · Motor (motorcycle) · Bus · Truk (truck) |
| Pollutants | CO₂ · CO₂eq (derived GWP₁₀₀) · CO · NOx · TSP · SO₂ · HC · CH₄ · N₂O |
| Time ranges | Semua · 1j · 24j · Kustom |
| Not in scope | Settings page, corridor/segment pickers, multi-camera ranking, map-led navigation |

Copy rules:

- Use human place names only: **Simpang Balaikota** and **Jalan Kenari**.
- Do not show camera or segment codes, coordinates, technical status codes, frame-rate counters, or engineering identifiers.
- No numbered nav/section labels, no decorative chips/badges, no uppercase micro-labels.

Data semantics that must stay visible:

- Live vehicle tiles are **vehicles counted in the displayed video frame** (synced directly from the same box timeline as the video overlay when HLS video is active, or from the latest tracking snapshot in MJPEG fallback), not hourly volume. The panel shows the filming time of that frame.
- Flow, composition, and VKT are **hourly aggregates** from periodic camera counts.
- VKT = flow × segment length (0.3494 km), shown as `km/jam` (rate), not a distance total.
- Emission values are **mass rates**: `g/min` and `kg/jam` for each pollutant. CO₂ is the headline, all eight physical pollutants are present, and **CO₂eq** (IPCC AR6 GWP₁₀₀: `CO₂ + 27 × CH₄ + 273 × N₂O`) is displayed alongside them as a derived GHG-equivalent metric that is never summed into physical mass totals or 100% mass shares.
- A live image and an aggregate can have different freshness. Do not present stale aggregates as live values.

---

## 2. Visual direction

- **Ruled grid.** Sections meet at 1px lines and run edge to edge. They are not floating cards. Only charts, tiles and popups get a border of their own.
- **Warm paper, near-black ink.** Light is cream, dark is neutral near-black. Neither is an inversion of the other.
- **Black is the action colour.** Orange marks the brand squares, focus and CO₂. It is never a button.
- **Squares, not circles.** Legend swatches, status marks and the header motif are square.
- **The stepped squares** appear once per page, in the title band, away from data.
- No gradients, glows, blurred overlays, pills or shadows heavier than the popup shadow.
- No eyebrow labels, no uppercase, no subtitle that repeats the title.
- **Bang Jo is a traffic light** (abang = red, ijo = green). Three square lamps cycle while it thinks, end green on an answer and red on a stop or error. The street marks beside it are one per vehicle in the latest camera reading, never decoration, and disappear when that reading is over a minute old.
- Bang Jo's thread fades out above the composer. It is the only fade in the product.

## 3. Tokens

### 3.1 Surfaces and text

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `#fbfbf8` | `#101013` | Page and panels |
| `--surface` | `#f5f4ef` | `#1a1a1e` | Sidebar, empty states, lead tile |
| `--secondary` / `--muted` | `#ebe9e0` | `#27272b` | Selected item, skeleton |
| `--pressed` | `#07070b1a` | `#f9f9fb29` | Active press fill (one step stronger than `--accent`) |
| `--border` | `#e4e3de` | `#27272b` | Section rules |
| `--border-strong` | `#c9c9c4` | `#474754` | Controls, chart baseline |
| `--foreground` | `#18181b` | `#fafaf4` | Text |
| `--muted-foreground` | `#67676f` | `#a1a1aa` | Labels, metadata |
| `--primary` | `#09090b` | `#fafaf4` | Primary button |
| `--brand` / `--ring` | `#ff5229` / `#fa500f` | `#ff5229` | Header squares, focus |
| `--success` / `--warning` / `--destructive` | `#1b7250` / `#7b5401` / `#ad0e00` | `#6cd2a7` / `#fec63a` / `#ff6660` | Live / late / offline |

`--muted-foreground` is one step darker than the reference in light, so small labels stay readable on `--surface`.

### 3.2 Data colours

Each colour is a step of the reference palette. Neighbours in every chart, and every series preset, stay at least ΔE 8 apart for protan and deutan readers and 3:1 against the background. Re-run a colour-blind check before changing one.

| Series | Token | Light | Dark |
|---|---|---|---|
| CO₂ | `--c-co2` | `#fa500f` | `#ff5229` |
| CO₂eq | `--c-co2eq` | `#0e7490` | `#22d3ee` |
| CO | `--c-co` | `#7a2694` | `#9734b5` |
| NOx | `--c-nox` | `#3aa475` | `#3aa475` |
| TSP | `--c-tsp` | `#0082e6` | `#2a9afb` |
| SO₂ | `--c-so2` | `#a80e78` | `#f95e93` |
| HC | `--c-hc` | `#a77201` | `#a77201` |
| CH₄ | `--c-ch4` | `#0262bf` | `#0262bf` |
| N₂O | `--c-n2o` | `#c4001d` | `#c4001d` |
| Mobil | `--v-car` | `#0082e6` | `#2a9afb` |
| Motor | `--v-motorcycle` | `#fa500f` | `#ff5229` |
| Bus | `--v-bus` | `#318e68` | `#3aa475` |
| Truk | `--v-truck` | `#a77201` | `#a77201` |

A bar that is context rather than the point uses `--chart-neutral`.

### 3.3 Type

| Role | Face | Size / line |
|---|---|---|
| Page title | Onest 500, −0.02em | 44/52, 32/40 on narrow |
| Lead figure | Onest 500 | 24/32 to 44/52 |
| Panel title | Onest 500 | 16/24 |
| Body, table | Inter 400 and 500 | 14/20 |
| Label, metadata | Inter 400 | 13/20 |
| Chart axis | Inter 400 | 12 |
| Time stamped on the feed | Space Mono 400 | 12 |
| Bang Jo's greeting, answers and status | Source Serif 4 | 16/26, greeting 32/40 |

All four are under the SIL Open Font License and are self-hosted by `next/font`. Onest stands in for the reference's own typeface, which is not licensed to us. Figures that change while you watch, and columns of figures, use `tabular-nums`.

### 3.4 Shape and size

Radius is 4px inside controls, 6px for controls, 8px for popups and tiles, and 0 for sections. Controls are 40px high, 44px on touch; compact controls (32px text buttons, segmented items, sort button) extend their touch hit area to 44px via pseudo-element under `pointer: coarse` without shifting layout or overlapping neighbours. Small icon buttons are 40px on touch, because they sit too close together to extend. The header is 48px. Bang Jo's composer and question bubbles are the one exception, at 20px. Page gutters are 16px on phones and 24px from 768px.

---

## 4. Theme and language behavior

### Boot and persistence

Keys: **`ecotraffic.theme`** (`dark` | `light`) and **`ecotraffic.lang`** (`id` | `en`). 

1. Read the URL overrides first (`?theme=`, `?lang=`) — review only, not persisted.
2. Else read the stored key.
3. Theme fallback: `prefers-color-scheme: light` → light, otherwise dark.
4. Language fallback: **Indonesian** (do not infer from the browser locale).
5. Apply `data-theme` and `lang` to `<html>` in an inline head script **before first paint** to avoid a flash.
6. On user toggle: update the DOM, persist the key, update `aria-pressed` and the accessible label. A system-theme change only applies while no stored theme exists.

Implementation notes: put the boot script in the Next root layout `<head>`; add `suppressHydrationWarning` to `<html>`; set `color-scheme` per theme. Do not store a preference when only a review URL overrides it.

### Language scope

- All copy, labels, placeholder text, ARIA labels, chart axis labels, number/date formats, units, CSV headers, CSV filename, and Bang Jo answers switch.
- Invariants: human place names `Simpang Balaikota` and `Jalan Kenari`, pollutant chemical labels (CO₂, CO₂eq, CO, NOx, TSP, SO₂, HC, CH₄, N₂O). No camera slugs, segment codes, or coordinates are shown.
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
| Invariant | `g/min` | `g/min` |

Use `Intl.NumberFormat`/`Intl.DateTimeFormat`, not manual string replacement. Keep at most 1 decimal for percentages, 1 for KPI flow, 1 for CO₂ kg/h, 2–3 for trace pollutants. Do not force trailing zeros.

---

## 5. Status, freshness, and honest states

| State | Feed | Data panels | Copy / action |
|---|---|---|---|
| Live | Smooth live video with client-drawn vehicle boxes and monitored area; split 1px ruled HUD bar shows `Langsung` + filming lag (`tertunda N dtk` / `Ns behind`) once lag ≥ 2 s | Vehicle tiles stay locked to the displayed video frame; emissions and CO₂ chart stay current | Normal; no banner |
| Loading | Connecting overlay, previous image dimmed | Skeletons, dashes, `aria-busy` | "Menyinkronkan umpan kamera"; no fake values |
| Empty | Image live, monitored area visible, detections hidden, "no vehicles in monitored area" message | No zero-filled cards; an explicit empty explanation and a "expand to 24h" action | "Gambar terpantau, tanpa deteksi" |
| Delayed | Latest image with stall gap; overlays optional | Values dimmed / timestamped; no "current" claim | "Tertunda 8 dtk" |
| Error | Latest image retained, offline scrim, plain human error explanation (no diagnostic code) | Error card, retry, export disabled | "Umpan kamera terputus"; no stale values as current |

### Live video HUD & overlays

- The feed renders lossless camera video (`hls.js` on Chrome, Firefox, and Android; native HLS on Safari/iPhone) with a transparent `<canvas>` overlay aligned to the `object-contain` video rectangle so boxes stay locked to vehicles in both the dashboard card and fullscreen dialog.
- When HLS video is unavailable or a slow connection repeatedly stalls, the feed falls back automatically to the annotated MJPEG stream without surfacing protocol errors or retry counters. While on MJPEG it checks HLS in the background and returns to it once new video is being published (first check after 30 s, waiting longer after repeated failures, up to 5 minutes).
- Top-left HUD: one 1px-ruled dark bar (`border-white/15 bg-black/75`) pairing the square live status dot + label with a right-hand monospace filming-lag cell (`tertunda N dtk` / `Ns behind`) whenever filming lag is ≥ 2 s.
- Top-right HUD: square dark controls (40px, 44px on touch) for toggling **vehicle boxes** (`Kotak kendaraan` / `Vehicle boxes`), toggling the **monitored area** (`Area pantau` / `Monitored area`), pause/resume, and fullscreen. Both overlay toggles remain usable while paused and preserve the frozen frame.
- Canvas overlays use the dark-mode data palette (`--v-car`, `--v-motorcycle`, `--v-bus`, `--v-truck` equivalents) for vehicles inside the monitored area, muted gray outlines outside it, and localized class labels (`#id Mobil` / `#id Car`) on a dark high-contrast strip—never raw model confidence or internal slugs.
- Bottom-left HUD: filming time of the displayed frame in WIB (`Gambar HH.MM.SS WIB` / `Image HH:MM:SS WIB`), Space Mono 12px.

Rules:

- Do not render `0` for a missing observation. Use an em dash and a reason. Zeros are valid only when the camera truly counted zero.
- Keep the last image visible during an outage, clearly labelled with its age.
- Exports are disabled while the history source is unavailable.
- The empty/error states must not silently fall back to another camera or segment.
- Error panels offer a retry. An empty history offers a longer period.
- The strip under the feed claims "now", so an unconfirmed saved flow shows as a dash. The panels beside it keep the reading and print its time.
- The header says `Langsung` only while messages keep arriving. After 30 seconds without one it says `Tertunda`.
- A trace amount that would round to zero prints as `<0,01`. Zero is reserved for a true zero.

---

## 6. Layout

- **Header.** Sidebar button, brand, place, connection status, theme, language, Bang Jo. Phones move the status to a second row.
- **Sidebar (240px open / 48px collapsed).** On desktop it stays still at 240px and the page content slides over it in 200ms, from the brand cell border (240px) to the toggle cell (48px), so labels are wiped by the content's edge. The content's right edge never moves, and icons stay on the 24px axis. When collapsed, UI SDK tooltips appear to the right on hover or focus; items remain clickable and keyboard-focusable. Below 1024px it is a drawer.
- **Pages** size themselves from their own width with container queries, because the sidebar can take 240px of the window.
- **Live Monitor.** Feed, flow, and the map on the left. Vehicle counts, eight pollutants + CO₂eq, and the 30-minute CO₂eq chart on the right. In one column the map goes last.
- **Emisi & Tren.** The trend with series toggles, mass composition, CO₂eq peak.
- **Kendaraan.** Total flow and VKT, one table per class with its share bar, stacked flow over time.
- **Riwayat.** Date-range filter (`Semua` · `1j` · `24j` · `Kustom` in WIB) and Export CSV (with anchored confirmation popover naming the active range) in the toolbar, then the table edge to edge. Below 768px each record takes two lines with no sideways scroll: time, flow, CO₂eq and total, then the class split and VKT, under a header that sticks to the top.
- **Bang Jo.** A full-screen chat that can dock as a 400px panel over the page. Nothing behind it moves. The conversation list sits under the chat, which slides off it like the sidebar. Built from shadcn `message-scroller`, `message`, `bubble` and `marker`; answers are Markdown styled by shadcn Typeset (`src/app/typeset.css`, preset `typeset-chat`).

Each figure appears once per view. A bar may repeat the numbers in the list under it, and nothing else may.

## 7. Charts

- Recharts, styled by `components/charts/theme.tsx`: horizontal hairlines, one stronger baseline, no axis lines, no frame.
- Marks never animate. Charts redraw once after a panel slide, not during it.
- Lines are 2px with no dots. Gaps in the data stay gaps.
- The series toggles are the legend.
- The scale turns logarithmic when the latest values differ by more than 30 times, and the panel says so.
- Ranges longer than a week label each day once.
- Every chart has an accessible name, and the exact values are in a list or the tooltip.

## 8. Interaction and motion

- UI SDK supplies focus, keyboard and dismissal. Do not hand-roll a popup.
- Popups fade and scale from 0.97 in 150ms and leave in 100ms with CSS transitions, so they reverse from wherever they are. Do not use `@keyframes` for anything that opens and closes.
- Range, tab and view switches are instant.
- The hover cursor of everything clickable is `--cursor-interactive` in `globals.css`. Components never set a cursor, and `bun lint` rejects `cursor-*` classes.
- Free-standing buttons and toggles scale to 0.97 while pressed. Ruled cells, nav rows, list rows, sort buttons, segmented items, calendar days/nav buttons, and drawer edge triggers change to `--pressed` instantly (`duration-0`) with no scale; the primary cell darkens its own fill.
- The content slides over the sidebar in 200ms. Bang Jo and the phone menu use UI SDK's drawer spring and can be swiped away on touch; opening Bang Jo from `Ctrl+K` / `Cmd+K` skips its slide.
- Theme switches set `<html data-theme-switching>` to disable all transitions during the change.
- The map and camera picture fade in over 200ms when first ready.
- Reduced motion drops movement and loops and keeps fades and colour.
- Loading keeps the real labels and puts a skeleton only where the value goes, at the value's size.

---

## 9. Copy and content rules

- Default language Indonesian; English is a peer, not a translation afterthought. Use the same information order and density.
- Tone: factual, civic, terse. Name the object and the window. Avoid marketing adjectives and "AI magic" language.
- Use human place names only ("Simpang Balaikota", "Jalan Kenari"); never surface camera slugs, segment codes, coordinates, protocol errors, retry counters, or frame-rate numbers. No uppercase micro-labels and no decorative chips.
- Percent deltas carry a sign and say what they compare with.
- Never print "N/A" for a field that is still computing; use a dash and a state reason. Never print zero for absent data.
- Bang Jo: answer with figure + window + place; separate observation from inference; if data is unavailable, say so and point to the state.
- CSV header and filename are localized; numbers use dot decimals in CSV for machine use, while the UI uses locale formatting.
- "VKT" stays as the term; the English subtitle may say "vehicle-kilometres per hour". Explain the segment length once.
