"""Hugging Face Spaces (Free Gradio SDK + CPU Basic) entrypoint.

Runs the EcoTraffic GIS FastAPI server + embedded YOLO ByteTrack live tracker
on port 7860 without requiring Docker SDK or external Redis.

Set ``app_file: hf_app.py`` in the Space's README.md frontmatter.
"""

import os
import uvicorn

os.environ.setdefault("YOLO_DEVICE", "cpu")
os.environ.setdefault("TORCH_NUM_THREADS", "2")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("YOLO_CONFIG_DIR", "/tmp/Ultralytics")
os.environ.setdefault("DEPLOY_MODE", "full")
os.environ.setdefault("LIVE_ONLY_MODE", "true")
os.environ.setdefault("EMBEDDED_TRACKER", "true")
os.environ.setdefault("TRACK_CAMS", "atcs_balaikota_timur")
os.environ.setdefault("TRACK_FPS", "3.0")
os.environ.setdefault("STREAM_FPS", "3.0")

from app.main import app  # noqa: E402

if __name__ == "__main__":
    port = int(os.getenv("PORT", "7860"))
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=port,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
