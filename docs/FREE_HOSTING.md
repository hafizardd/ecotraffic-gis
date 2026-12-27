# Free-Tier Deployment Guide ($0/month — Live YOLO Tracking Included)

This guide deploys **EcoTraffic GIS** for **$0/month** with no credit card required, including **live YOLO + ByteTrack vehicle tracking** for `atcs_balaikota_timur` (Simpang Balaikota View Timur), road segment emissions, analytics, and the BangJo AI assistant — with **no external Redis needed**.

## Stack Overview (100% Free — No Credit Card Required)

| Layer | Host | Cost / Limits |
|---|---|---|
| **Frontend** (Next.js static export) | **Cloudflare Workers Static Assets** | $0 — unlimited bandwidth, zero cold starts |
| **Backend API + Live YOLO Tracker** (FastAPI + ByteTrack) | **Hugging Face Spaces (Free Docker)** | $0 — 2 vCPU, 16 GB RAM, WebSockets + MJPEG supported |
| **Database** (PostgreSQL + PostGIS) | **Supabase Free** | $0 — 500 MB storage, PostGIS built-in |

---

## 1. Database — Supabase Free (PostgreSQL + PostGIS)

1. Create a free project on [Supabase](https://supabase.com/) (choose **Singapore `ap-southeast-1`** for lowest latency from Indonesia).
2. In **SQL Editor**, enable PostGIS:
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```
3. Copy the **Session Pooler** (or Transaction Pooler) connection string and prepare both URLs:
   - `DATABASE_URL`: `postgresql+asyncpg://postgres.<ref>:<password>@<host>:5432/postgres`
   - `DATABASE_URL_SYNC`: `postgresql+psycopg2://postgres.<ref>:<password>@<host>:5432/postgres`
4. Run migrations & seed locally against Supabase once:
   ```bash
   cd backend
   DATABASE_URL="<async-url>" DATABASE_URL_SYNC="<sync-url>" alembic upgrade head
   DATABASE_URL="<async-url>" DATABASE_URL_SYNC="<sync-url>" python -m app.seed
   ```

---

## 2. Backend API + Live YOLO Tracker — Hugging Face Spaces (Free Gradio SDK + CPU Basic)

Hugging Face Spaces' **Gradio SDK + CPU Basic** tier is **100% free (2 vCPU, 16 GB RAM)** — no Docker SDK payment needed. Gradio Spaces runs our `hf_app.py` entrypoint on port `7860`, serving FastAPI + the in-process YOLO ByteTrack worker with no Redis required.

1. Create a new **Space** on [Hugging Face](https://huggingface.co/new-space):
   - **SDK:** `Gradio` → **Blank**
   - **Space Hardware:** `CPU Basic` *(Free · 2 vCPU · 16 GB RAM — do not use ZeroGPU for continuous CCTV streams)*
2. In your Space's `README.md` frontmatter, set `app_file: hf_app.py`:
   ```yaml
   ---
   title: EcoTraffic GIS
   sdk: gradio
   app_file: hf_app.py
   ---
   ```
3. Push the contents of `backend/` to the Space repo, with:
   - `hf_app.py` and `packages.txt` at the Space root
   - `requirements.txt` generated from `backend/uv.lock` (the export command is in `.github/workflows/sync-hf-space.yml`)
   - `yolo/best100.pt` tracked via Git LFS (`git lfs track "*.pt"`)

   After the first push, `.github/workflows/sync-hf-space.yml` keeps the Space in
   sync: every push to `main` that touches `backend/` mirrors it into the Space
   (tests and secrets excluded), uploads `backend/yolo/*.pt`, and overlays the Space-specific
   `README.md` from `deploy/hf-space/` plus a `requirements.txt` exported from
   `backend/uv.lock`. Add the repository
   secret `HF_TOKEN` (a Hugging Face token with write access) under GitHub →
   Settings → Secrets and variables → Actions. When you change
   `sdk_version` there, change the `gradio` pin in `backend/pyproject.toml` too. The Space
   never runs database migrations: apply them to Supabase yourself.
4. In **Space → Settings → Variables and secrets**, add:
   - **Secrets:**
     - `DATABASE_URL` = your Supabase `postgresql+asyncpg://...` URL
     - `DATABASE_URL_SYNC` = your Supabase `postgresql+psycopg2://...` URL
     - `SECRET_KEY` = any random 32+ char string
     - `GROQ_API_KEY` = your Groq API key (for BangJo AI)
     - `BANGJO_FALLBACK_API_KEY` = *(optional — only if `BANGJO_FALLBACK_BASE_URL` points to a different OpenAI-compatible provider)*
   - **Variables:**
     - `CORS_ORIGINS` = `https://<your-frontend>.workers.dev`
     - `EMBEDDED_TRACKER` = `true`
     - `TRACK_CAMS` = `atcs_balaikota_timur`
     - `TRACK_FPS` = `6.25`
     - `STREAM_FPS` = `6.25`
     - `LIVE_HLS_ENABLED` = `true` *(publishes lossless 2-second `.ts` parts + box JSON files; set `false` to roll back to MJPEG only)*
     - `LIVE_MJPEG_FALLBACK` = `true` *(keeps `/tracked.mjpg` updated as fallback for slow connections during rollout)*
     - `HLS_SEGMENT_CONNECTIONS` = `4` *(optional, this is the default: connections used to download each 10 s chunk from the city server; more lowers the live delay, `1` turns it off)*
     - `DEBUG` = `false`
     - `BANGJO_FALLBACK_MODEL` = `openai/gpt-oss-20b` *(optional backup model on Groq when the primary model is rate-limited; reuses `GROQ_API_KEY`)*
     - `BANGJO_FALLBACK_BASE_URL` = *(optional — full chat completions URL if the backup model uses a different OpenAI-compatible provider)*
4. Once the Space shows **Running**, verify:
   - `https://<your-hf-user>-<your-space>.hf.space/health`
   - Expected response:
     ```json
     {"status":"ok","mode":"full","embedded_tracker":true,"track_cams":["atcs_balaikota_timur"]}
     ```
   - Live annotated MJPEG stream:
     `https://<your-hf-user>-<your-space>.hf.space/api/cameras/atcs_balaikota_timur/tracked.mjpg`

> **Tip:** Free Spaces sleep after 48 hours of inactivity. Add a free 30-minute ping to `/health` (e.g. UptimeRobot or a GitHub Actions cron) if you want it always awake.

---

## 3. Frontend — Cloudflare Workers Static Assets

1. In **Cloudflare Dashboard → Workers & Pages → `ecotraffic-gis` → Settings → Build → Variables and secrets**, update:
   - `NEXT_PUBLIC_API_URL` = `https://<your-hf-user>-<your-space>.hf.space` *(no trailing slash)*
   - `NEXT_PUBLIC_WS_URL` = `wss://<your-hf-user>-<your-space>.hf.space` *(optional — derived automatically from `NEXT_PUBLIC_API_URL`)*
   - `STATIC_EXPORT` = `true`
   - `NEXT_PUBLIC_EDGE_CACHE` = `true` *(sends dashboard reads and live HLS parts through the edge cache below)*
   - `NEXT_PUBLIC_LIVE_VIDEO_MODE` = `hls` *(set `mjpeg` for instant rollback to the legacy MJPEG player)*
   - `NEXT_PUBLIC_LIVE_VIDEO_EDGE_CACHE` = `true` *(optional — set `false` to serve HLS parts straight from the Space)*
   - `BUN_VERSION` = `1.5.0`
2. Trigger a redeploy so the static bundle embeds your Hugging Face Spaces backend URL.
3. Open `https://<your-frontend>.workers.dev/` — it automatically focuses on `Simpang Balaikota View Timur` (`atcs_balaikota_timur`) with live YOLO bounding boxes, track IDs, real-time WebSocket emissions, analytics, and BangJo AI.

### Edge cache for dashboard reads and live HLS parts

`frontend/worker/index.ts` runs in front of the static assets for `/api/*` only. It caches:

1. Read-only dashboard `GET` endpoints (the list in `is_cacheable_path`, `backend/app/core/cache.py`):
   - **Window:** 15 s fresh, then up to 60 s stale while refreshing in the background.
   - **Refetches:** `Cache-Control: no-cache` or `max-age=0` bypasses the edge copy and refreshes it.
2. Published 25 FPS live video HLS endpoints (`/api/cameras/{id}/hls/playlist.m3u8`, `/api/cameras/{id}/hls/parts/{part_id}.ts`, `/api/cameras/{id}/hls/parts/{part_id}.json`):
   - **Window:** playlist cached for `1 s`; content-versioned `.ts` parts and `.json` box timelines cached for `60 s` (`immutable`).
   - **Safety:** errors (`404`, `503`, `5xx`), empty bodies, and non-matching content types are never stored.
   - **Fallback:** if the Worker does not answer (e.g. daily quota reached) or `NEXT_PUBLIC_LIVE_VIDEO_EDGE_CACHE=false`, the browser asks the Space directly; if HLS is unavailable or repeatedly stalls on a slow connection, the player falls back to `/tracked.mjpg` and returns to HLS once the playlist is moving again.

Exports, MJPEG, chat, telemetry and the WebSocket still go straight to the Space.

- **Backend URL:** `API_ORIGIN` in `frontend/wrangler.jsonc`. The deploy workflow overrides it with
  `NEXT_PUBLIC_API_URL`; if you deploy another way, set it to your own Space.

Check it with `curl -sD - -o /dev/null https://<your-frontend>.workers.dev/api/cameras`: the
`x-edge-cache` header says `HIT`, `STALE`, `MISS` or `REVALIDATED`.
