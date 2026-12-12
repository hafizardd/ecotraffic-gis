"""Hugging Face Spaces (Free Gradio SDK / ZeroGPU) entrypoint.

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

from app.main import app as fastapi_app  # noqa: E402


def _build_app():
    try:
        import gradio as gr
    except ImportError:
        return fastapi_app

    try:
        import spaces

        @spaces.GPU
        def _status_probe():
            return "EcoTraffic GIS Live Tracker Running"
    except ImportError:
        def _status_probe():
            return "EcoTraffic GIS Live Tracker Running"

    with gr.Blocks(title="EcoTraffic GIS Backend") as demo:
        gr.Markdown(
            "# EcoTraffic GIS — Live YOLO Tracking API\n"
            "Endpoints: `/health`, `/api/cameras`, `/api/cameras/atcs_balaikota_timur/tracked.mjpg`, `/ws/emissions`"
        )
        btn = gr.Button("Check Status")
        out = gr.Textbox(label="Status")
        btn.click(_status_probe, outputs=out)

    # FastAPI routes registered on fastapi_app take precedence over the "/" mount.
    return gr.mount_gradio_app(fastapi_app, demo, path="/")


app = _build_app()

if __name__ == "__main__":
    port = int(os.getenv("PORT", "7860"))
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=port,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
