# EcoTraffic GIS

A single-CCTV live traffic and emission monitoring dashboard for **Simpang Balaikota · Jalan Kenari, Yogyakarta**. The app turns one annotated CCTV feed into live vehicle counts, eight pollutant rates, VKT and flow analytics, a searchable history ledger, and a bilingual project assistant.

## What it does

- Streams the live annotated CCTV feed (`/tracked.mjpg`) with the monitored area and vehicle tracks.
- Detects and tracks cars, motorcycles, buses and trucks with YOLO + ByteTrack.
- Computes current emission rates for eight pollutants: CO₂, CO, NOx, TSP, SO₂, HC, CH₄, N₂O.
- Shows live vehicle counts, flow, VKT, composition and a rolling CO₂ chart.
- Provides time-ranged analytics (latest, 1 h, 3 h, 12 h, 24 h, custom), pollutant trends, composition and peak windows.
- Keeps a single-camera history ledger with sorting, pagination, CSV export and bulk deletion.
- Includes **Bang Jo**, a single-CCTV assistant that answers in Indonesian or English.
- Supports a dark control-room theme and a light theme, plus an Indonesian/English UI toggle. Preferences persist; the first visit follows the OS theme and defaults to Indonesian.

## Stack

- **Backend:** FastAPI, SQLAlchemy, Alembic, PostgreSQL/PostGIS, Redis, Celery, YOLO, ByteTrack, OpenCV.
- **Frontend:** Next.js 16.2.6, React, TypeScript, Tailwind CSS, MapLibre, Recharts.
- **Design:** [`docs/design-system.md`](docs/design-system.md) · interactive mockups in [`docs/mockups/`](docs/mockups/index.html).

## Repository layout

```text
backend/
  app/
    core/                # config, database, redis, Celery app, HTTP errors
    cameras/             # CCTV registry, HLS proxy, snapshots
    segments/            # road segment and camera mapping
    emissions/           # calculation rules, facts, reconciliation task
    analytics/           # charts, history table, exports
    live/                # current state, WebSocket, browser updates
    tracking/            # stream capture, YOLO detector, ROI, vehicle counting
    bangjo/              # chat assistant
    observability/       # metrics and logging
  data/                  # single road segment GeoJSON and seed data
  migrations/            # Alembic migrations
  scripts/               # manual camera and detector checks
  tests/
frontend/
  src/
    app/                 # Next App Router shell
    components/          # Live Monitor, analytics, history, Bang Jo, MapLibre
    context/             # emissions, analytics, theme, language
    i18n/                # Indonesian/English strings and localized formatting
    services/            # API/WebSocket/MJPEG clients
docs/
  design-system.md
  mockups/
```

Backend features share the same file names, and imports only point down this list. A file that grows too big becomes a folder with the same name. `uv run lint-imports` checks this.

Code is written as functions that take what they need as arguments. State is a frozen dataclass, and a step returns a new one: `(state, input) -> (new state, output)`.

| File | Holds |
| --- | --- |
| `handler.py` / `worker.py` | HTTP and WebSocket routes / Celery tasks and the tracker loop |
| `dependencies.py` | what routes and the tracker are given: database, live store, HTTP client, filters |
| `service.py` | what the feature does |
| `repository.py` / `client.py` | our data (Postgres, Redis) / systems we call (CCTV, LLM, YOLO) |
| `domain.py` | pure rules and calculations: no I/O, clock or settings; those are passed in |
| `model.py` / `schema.py` | tables / request and response shapes |

## Quick start (Docker)

1. Copy and edit the environment files:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Set the database/Redis URLs in `backend/.env` for the Compose network (`postgres`, `redis`) and the browser-facing API/WebSocket URLs in `frontend/.env` (`http://localhost:8080`, `ws://localhost:8080`).

2. Start Postgres/Redis and the backend:

```bash
docker compose up -d postgres redis backend
docker compose exec postgres psql -U postgres -d ecotraffic -c "CREATE EXTENSION IF NOT EXISTS postgis;"
docker compose exec backend alembic upgrade head
docker compose exec backend python -m app.seed
```

3. Run the full live stack (tracker + segment worker + frontend):

```bash
docker compose --profile live-cv up --build
```

The frontend is available at <http://localhost:3000>; the API is at <http://localhost:8080>.

## Quick start (local Python)

Requires [uv](https://docs.astral.sh/uv/) and [Bun](https://bun.com) 1.5+. `uv sync` installs Python 3.12 and the CV runtime:

```bash
cd backend
uv sync
$env:DATABASE_URL="postgresql+asyncpg://postgres:password@localhost:5432/ecotraffic"
$env:DATABASE_URL_SYNC="postgresql+psycopg2://postgres:password@localhost:5432/ecotraffic"
$env:REDIS_URL="redis://localhost:6379/0"
$env:EMBEDDED_TRACKER="true"
uv run python -m alembic upgrade head
uv run python -m app.seed
uv run python -m uvicorn app.main:app --port 8000
```

Run the frontend in another shell:

```bash
cd frontend
bun install
$env:NEXT_PUBLIC_API_URL="http://127.0.0.1:8000"
$env:NEXT_PUBLIC_WS_URL="ws://127.0.0.1:8000"
bun dev
```

The active model is `backend/yolo/best30.pt`; `YOLO_MODEL_PATH` defaults to it. A stale path to a removed weight falls back to `best30.pt` with a warning.

## Single-CCTV data flow

```text
CCTV HLS stream
  -> YOLO + ByteTrack (embedded tracker or tracker container)
  -> camera emission aggregates + segment flow observations (PostgreSQL)
  -> segment calculation worker (Celery)
  -> segment emission facts + Redis live state
  -> WebSocket + REST analytics
  -> Next.js Live Monitor / Emisi & Tren / Kendaraan / Riwayat / Bang Jo
```

The segment worker reconciles closed observation windows. Run it with the `segment-worker` Compose service, or invoke it manually during local work:

```bash
docker compose exec backend python -c "from app.emissions.worker import recalculate_segment_emissions; recalculate_segment_emissions()"
```

History starts empty on a fresh database by design; the ledger fills as the live tracker produces segment windows. Values flagged as estimated are never presented as measured.

## Main API endpoints

| Endpoint | Purpose |
|---|---|
| `GET /health` | Liveness and runtime mode |
| `GET /api/cameras` | The single active camera |
| `GET /api/cameras/{id}/tracked.mjpg` | Annotated MJPEG stream |
| `GET /api/cameras/{id}/emissions?limit=N` | Recent camera emission rows |
| `GET /api/cameras/{id}/live/playlist.m3u8` | Proxied HLS playlist |
| `GET /api/segments/geojson` | The monitored road segment |
| `GET /api/emissions/summary` | Current single-camera summary |
| `GET /api/emissions/{segment_id}` | Segment detail |
| `GET /api/analytics/emissions/latest` | Latest segment fact |
| `GET /api/analytics/emissions/trend` | Time-bucketed pollutant trend |
| `GET /api/analytics/emissions/composition` | Pollutant mass composition |
| `GET /api/analytics/emissions/vehicles` | Flow, VKT, composition and hourly series |
| `GET /api/analytics/emissions/history` | Paginated history ledger |
| `GET /api/analytics/emissions/export` | CSV/JSON export |
| `DELETE /api/analytics/emissions/history` | Delete page/scope history |
| `WS /ws/emissions` | Camera and segment live updates |
| `POST /api/chat/bangjo` | Bang Jo chat (`language: "id" | "en"`) |

## Frontend

- **Live Monitor:** annotated feed, four live metrics, vehicle counts, current emission snapshot and rolling CO₂ chart, plus a compact MapLibre location card.
- **Emisi & Tren:** eight pollutant cards, multi-pollutant trend with presets, mass composition and peak window.
- **Kendaraan:** total flow/VKT, per-class flow/VKT, composition, share and hourly trend.
- **Riwayat:** single-camera ledger with period filters, time sorting, pagination, CSV export and bulk delete.
- **Bang Jo:** right-side assistant drawer; quick questions and answers follow the selected language.

The approved visual source is [`docs/mockups/index.html`](docs/mockups/index.html); the implementation spec is [`docs/design-system.md`](docs/design-system.md).

## Tests

```bash
cd backend
uv run ruff check
uv run ruff format --check
uv run ty check
uv run pytest -q

cd frontend
bun lint
bun fmt --check
bun check
bun test
bun run build
```

Analytics tests that need a disposable PostgreSQL database read `ANALYTICS_TEST_DATABASE_URL`.

## Documentation

- [Emission analytics](docs/emission-analytics.md)
- [Observability](docs/observability.md)
- [Free hosting](docs/FREE_HOSTING.md)
- [Design system](docs/design-system.md)
- [UI mockups](docs/mockups/README.md)

The historical proposal summary in `docs/EcoTrafficGIS_Proposal_PRD_Detailed_Summary.md` describes the original multi-corridor concept; the current implementation is the single-CCTV scope above.
