# Free-Tier Deployment Guide ($0/month)

This guide deploys **EcoTraffic GIS** for **$0/month** with no credit card required by using **Lite Mode** (`DEPLOY_MODE=lite`), which runs Replay Mode, H3 Activity Grid, Road Segments, Analytics, and the BangJo AI assistant without requiring Redis or a 24/7 PyTorch container.

## Stack Overview (100% Free — No Credit Card Required)

| Layer | Host | Cost / Limits |
|---|---|---|
| **Frontend** (Next.js static export) | **Cloudflare Pages** | $0 — unlimited bandwidth, zero cold starts |
| **Backend API** (FastAPI Serverless) | **Vercel Hobby** *(or Render Free)* | $0 — no credit card, fast ~1s cold starts, 300s timeout |
| **Database** (PostgreSQL + PostGIS) | **Supabase Free** | $0 — 500 MB storage, PostGIS built-in |
| **Live CV Snapshots** *(optional)* | **GitHub Actions Cron** | $0 unlimited on public repos |

---

## 1. Database — Supabase Free (PostgreSQL + PostGIS)

1. Create a free project on [Supabase](https://supabase.com/).
2. In **SQL Editor**, enable PostGIS:
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```
3. Copy the **Session Pooler** (or Direct IPv4) connection string and prepare both URLs:
   - `DATABASE_URL`: `postgresql+asyncpg://postgres.<ref>:<password>@<host>:5432/postgres`
   - `DATABASE_URL_SYNC`: `postgresql+psycopg2://postgres.<ref>:<password>@<host>:5432/postgres`
4. Run migrations & seed locally against Supabase once:
   ```bash
   cd backend
   DATABASE_URL="<async-url>" DATABASE_URL_SYNC="<sync-url>" alembic upgrade head
   DATABASE_URL="<async-url>" DATABASE_URL_SYNC="<sync-url>" python -m app.core.seed
   ```

---

## 2. Backend API — Render Free Web Service

1. Connect this GitHub repo to [Render](https://render.com/) using the included `render.yaml` blueprint (or create a Docker Web Service with `Root Directory = backend`).
2. Set the secret environment variables in Render Dashboard:
   - `DEPLOY_MODE=lite`
   - `DEBUG=false`
   - `DATABASE_URL` and `DATABASE_URL_SYNC` (from Supabase)
   - `CORS_ORIGINS=https://<your-site>.pages.dev`
   - `GROQ_API_KEY` (for BangJo AI assistant)
   - `OPENROUTER_API_KEY` (optional, for BangJo entity embeddings)
3. Verify `https://<your-api>.onrender.com/health` returns `{"status":"ok","mode":"lite"}`.

---

## 3. Frontend — Cloudflare Workers Static Assets (or Cloudflare Pages)

1. In **Cloudflare Dashboard → Workers & Pages → Create → Import a repository** (using `frontend/wrangler.jsonc`).
2. Configure build settings:
   - **Root directory:** `frontend`
   - **Build command:** `STATIC_EXPORT=true npm run build`
   - **Build output directory:** `out` (automatically picked up by `wrangler.jsonc` `assets.directory`)
3. Add **Build Variables** under **Settings → Build → Variables and secrets** (NOT *Runtime variables and secrets*, which is disabled for static-assets-only Workers; Next.js inlines `NEXT_PUBLIC_*` at build time):
   - `NEXT_PUBLIC_API_URL=https://<your-backend-domain>` *(e.g. `https://<your-api>.vercel.app` or `https://<your-api>.onrender.com`, no trailing slash)*
   - `NEXT_PUBLIC_WS_URL=wss://<your-backend-domain>` *(optional if using a WebSocket-capable backend; derived automatically from `NEXT_PUBLIC_API_URL` if omitted)*
   - `STATIC_EXPORT=true`
4. Redeploy so the static bundle embeds the env vars, and update `CORS_ORIGINS` on your backend with your final `https://<project>.workers.dev` (or `.pages.dev`) URL.

---

## 4. Lightweight Local Development

By default, `docker compose up` now starts **only** `postgres`, `redis`, `backend`, and `frontend` (skipping the heavy continuous YOLO tracker & Celery workers):

```bash
# Light local mode (Replay Mode, H3 Grid, Analytics, BangJo)
docker compose up --build

# Full live CV tracking mode (uses CPU-only PyTorch, capped at 2 FPS & 2 GB RAM)
docker compose --profile live-cv up --build
```
