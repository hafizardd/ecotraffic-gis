# Emission Analytics

Emission analytics uses `segment_traffic_observations` as its durable input and
`segment_emissions` as its analytical fact table. Redis keeps the current
segment state, and WebSocket messages deliver that state to the dashboard. The
REST analytics endpoints read PostgreSQL so trend, history, and export use the
same versioned facts.

## Calculation path

The tracker plays the HLS stream at real-time speed, sampling `TRACK_FPS` frames
per second of video. Each frame is cropped to the ROI, stretched to a square and
contrast-equalized like the training images, then run through OpenVINO on CPU.
Keep `TRACK_FPS` at 5 or more: below that, motorcycles move too far between
frames to be followed. A CPU that cannot keep up skips frames, never time.

Historical segment analytics uses tracked vehicle flow. `count_exits` counts a
ByteTrack identity once when it leaves the configured ROI after crossing at least
`TRACK_FLOW_MIN_TRAVEL` of the frame, so parked vehicles and short track
fragments are not counted. Its class is the one seen with most confidence over
the whole track. Counts are collected
over the measured capture duration and stored with
`vehicle_count_semantics=interval_count`.

For each vehicle category (`motorcycle`, `car`, `bus`, and `truck`), the segment
pipeline calculates:

```text
vehicles/hour = interval count * 3600 / observed seconds
VKT km/hour   = vehicles/hour * segment length km
emission g/hour = VKT km/hour * Tier-2 factor g/km
emission kg/hour = emission g/hour / 1000
```

The pipeline produces separate rates for TSP, CO, NOx, SO2, HC, CO2, CH4, and
N2O. A derived greenhouse-gas equivalent metric, **CO₂eq**, is computed on
compute/read using IPCC AR6 GWP₁₀₀ (`CO2 = 1`, `CH4 = 27.0`, `N2O = 273.0`):

```text
CO2eq = CO2 + 27.0 * CH4 + 273.0 * N2O
```

If any of `CO2`, `CH4`, or `N2O` is missing on a legacy row, `CO2eq` stays
`null` rather than coercing missing values to zero. Because `CO2eq` is a derived
composite of three physical gases, it is never added to `total_emissions_kg_h`,
`segment_map.total_emission`, or physical mass-composition percentages. Camera
occupancy remains available for the existing live camera view. If
an old segment observation only contains snapshot occupancy, its analytical
fact is labeled `live_occupancy_estimate` and `estimated`; it is never presented
as observed flow.

The segment observation window defaults to 60 seconds and is configured by
`SEGMENT_OBSERVATION_WINDOW_SECONDS`. The Celery schedule and flow measurement
use the same setting. A 10-second default was not adopted because it would
multiply inference-adjacent database writes and WebSocket/Redis traffic by six;
deployments can lower the setting after measuring GPU throughput, capture
continuity, database write capacity, and dashboard update load.

## Rate aggregation

The system monitors one segment, so samples are averaged inside each time
bucket and the same pollutant is never summed across time as if it were a total.
The service never combines different pollutants into an unlabeled total.

Default time buckets are:

| Selected range | Bucket |
| --- | --- |
| up to 1 hour | 1 minute |
| up to 3 hours | 5 minutes |
| up to 12 hours | 15 minutes |
| up to 24 hours | 1 hour |

Recalculations are versioned. For an identical segment and period, queries use
the highest calculation version and newest processing time. Only live/observed
segment facts are read; synthetic fallback and replay rows are not part of this
single-CCTV deployment.

## API and realtime contract

The router at `/api/analytics/emissions` exposes:

- `GET /latest` for the current eight physical pollutant rates plus derived `co2eq`.
- `GET /trend` for database-bucketed rates (including `co2eq_kg_h`).
- `GET /composition` for the eight physical pollutants plus derived `co2eq` (without double-counting physical mass shares).
- `GET /vehicles` for flow, VKT, class composition and the hourly series.
- `GET /history` for the paginated analytical ledger (with `co2eq` in `emissions_kg_h` and physical-only `total_emissions_kg_h`).
- `GET /export?format=csv|json&order=asc|desc` for the same filtered facts used by history (including `co2eq_kg_h` in CSV and `emissions_kg_h.co2eq` in JSON), streamed directly off the period-start index in the requested chronological order (`desc` by default).

All endpoints auto-scope to the one monitored segment; there are no segment or
corridor filter parameters. The time range is limited to 31 days, export to
100,000 facts, and history to 200 rows per page. Invalid ranges return explicit
4xx responses. Database failures return 503. Export includes units in the column
names or metadata and protects CSV cells that spreadsheet programs could
otherwise interpret as formulas.

Every `segment_update` includes the eight kg/hour values, category vehicle
volume, category VKT, `observed_at`, `processed_at`, freshness, provenance,
calculation mode, and calculation version. Redis updates use an atomic timestamp
comparison so late workers cannot replace newer state. The frontend applies the
same ordering check before updating its segment map.

## Data provenance and current assumptions

Emission factors come from `app/emissions/domain/tier2_factors.py`; the factor set and
road/control assumptions are copied into each fact's calculation metadata.
Road segment length is required for VKT. The analytics envelope keeps
`corridor_id`/`corridor_name` only as compatibility fields; the current product
presents the single road segment as **Jalan Kenari**, without a corridor picker
or multi-segment ranking.

`observed_at` represents when the source interval ended, while `processed_at`
records calculation time. The dashboard labels a value stale after the larger
of `DATA_AGING_THRESHOLD_SECONDS` and three observation windows. A Redis outage
does not roll back PostgreSQL facts: reconciliation can republish their latest
state later.
