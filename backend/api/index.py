"""Vercel Serverless entrypoint for EcoTraffic GIS FastAPI backend."""

import os
from pathlib import Path
import sys

# Ensure `backend/` is on sys.path so `from app.main import app` resolves
BACKEND_ROOT = str(Path(__file__).resolve().parent.parent)
if BACKEND_ROOT not in sys.path:
    sys.path.insert(0, BACKEND_ROOT)

# Default to Lite Mode on Vercel serverless (no Redis subscriber or background workers)
os.environ.setdefault("DEPLOY_MODE", "lite")

from app.main import app  # noqa: E402, F401
