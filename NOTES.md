# Notes

## Local stack

The app runs as a single-CCTV system against PostgreSQL/PostGIS and Redis. The active model is `backend/yolo/best30.pt`.

## How to reset the database

Everything below assumes Docker Compose. Stop any local uvicorn process first so `docker compose exec backend` talks to the container, not a local process.

1. Remove the containers and volume:

```bash
docker compose down -v
```

2. Start Postgres, Redis, and the backend:

```bash
docker compose up -d postgres redis backend
```

3. Create the PostGIS extension:

```bash
docker compose exec postgres psql -U postgres -d ecotraffic -c "CREATE EXTENSION IF NOT EXISTS postgis;"
```

4. Run migrations and seed the camera/segment:

```bash
docker compose exec backend alembic upgrade head
docker compose exec backend python -m app.core.seed
```

5. For live data, start the live profile and let the tracker and segment worker run:

```bash
docker compose --profile live-cv up -d tracker beat segment-worker
```

History starts empty by design. The tracker writes camera aggregates and segment observations and, right after each stored observation, reconciles closed 60-second windows into the ledger rows used by Emisi, Kendaraan and Riwayat (`SEGMENT_INLINE_RECONCILE=true`, the default). Beat + segment worker run the same reconciliation on a schedule as a backup; a Postgres advisory lock keeps the two from writing the same window. Expect the first rows 1–2 minutes after the tracker starts. This also covers single-process deployments (Hugging Face Space, `EMBEDDED_TRACKER=true`), which have no Celery.

To run the segment reconciliation manually after local observations exist:

```bash
docker compose exec backend python -c "from app.workers.segment_calculation_worker import recalculate_segment_emissions; recalculate_segment_emissions()"
```

## Updating after a git pull

New migrations and seed data may arrive with a pull. On an existing database you do not need to reset it:

```bash
git pull origin <branch>
docker compose up -d postgres redis backend
docker compose exec backend alembic heads          # expect one head
docker compose exec backend alembic upgrade head
docker compose exec backend python -m app.core.seed
docker compose up --build
```

If the live camera state looks stale, clear Redis keys matching `emission:segment:*` and restart the tracker/segment worker. The camera/segment registry and single-camera mapping are seeded idempotently.

## Clearing only segment-derived data

Keep cameras and the road segment, but remove live history:

```sql
TRUNCATE segment_emissions, segment_traffic_observations, emission_aggregates, emissions CASCADE;
```

Redis live state uses keys matching `emission:segment:*` and `emission:camera:*`; remove those keys when testing a clean realtime state.

## Migrations

1. Change the model in `backend/app/models/*`.
2. Generate a migration:

```bash
docker compose --env-file backend/.env run --rm backend alembic revision --autogenerate -m "migration message"
```

3. Apply it:

```bash
docker compose exec backend alembic upgrade head
```

## Model path

`YOLO_MODEL_PATH` should point to `yolo/best30.pt`. A stale path to a removed weight falls back to `best30.pt` at startup with a warning. Keep `TRACK_CAMS` at the single monitored camera and do not add city-wide datasets or replay imports; the backend and database cleanup intentionally removed them.
