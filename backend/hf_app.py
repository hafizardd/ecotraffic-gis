"""Hugging Face Spaces (Free Gradio SDK / ZeroGPU) entrypoint.

Runs the EcoTraffic GIS FastAPI server + embedded YOLO ByteTrack live tracker
on port 7860 without requiring Docker SDK or external Redis.

Set ``app_file: hf_app.py`` in the Space's README.md frontmatter.
"""

import os
from pathlib import Path

try:
    import spaces  # Must be imported before torch/ultralytics on ZeroGPU Spaces.
except ImportError:
    spaces = None

import uvicorn

_ROOT = Path(__file__).resolve().parent
os.chdir(_ROOT)


def _resolve_yolo_weights(default_path: Path) -> str:
    if default_path.is_file() and default_path.stat().st_size > 100_000:
        return str(default_path)
    space_id = os.getenv("SPACE_ID")
    if space_id:
        from huggingface_hub import hf_hub_download

        return hf_hub_download(
            repo_id=space_id,
            repo_type="space",
            filename=f"yolo/{default_path.name}",
        )
    return str(default_path)


os.environ.setdefault(
    "YOLO_MODEL_PATH", _resolve_yolo_weights(_ROOT / "yolo" / "best100.pt")
)
os.environ.setdefault("YOLO_DEVICE", "cpu")

# OpenCV's manylinux wheel bundles its own OpenSSL, which can't find Debian's
# CA bundle unless SSL_CERT_FILE is explicitly set.
if not os.environ.get("SSL_CERT_FILE"):
    try:
        import certifi

        os.environ["SSL_CERT_FILE"] = certifi.where()
    except ImportError:
        if os.path.isfile("/etc/ssl/certs/ca-certificates.crt"):
            os.environ["SSL_CERT_FILE"] = "/etc/ssl/certs/ca-certificates.crt"
os.environ.setdefault("TORCH_NUM_THREADS", "2")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("YOLO_CONFIG_DIR", "/tmp/Ultralytics")
os.environ.setdefault("DEPLOY_MODE", "full")
os.environ.setdefault("EMBEDDED_TRACKER", "true")
os.environ.setdefault("TRACK_CAMS", "atcs_balaikota_timur")
os.environ.setdefault("TRACK_FPS", "6.25")
os.environ.setdefault("STREAM_FPS", "6.25")
os.environ.setdefault("LIVE_HLS_ENABLED", "true")
os.environ.setdefault("LIVE_MJPEG_FALLBACK", "true")

from app.main import app as fastapi_app


def _build_app():
    try:
        import gradio as gr
    except ImportError:
        return fastapi_app

    if spaces is not None:

        @spaces.GPU
        def _status_probe():
            return "EcoTraffic GIS Live Tracker Running"
    else:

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

    # Disable Gradio 6 Node SSR so it does not bind port 7860 before uvicorn.
    return gr.mount_gradio_app(fastapi_app, demo, path="/", ssr_mode=False)


app = _build_app()

if __name__ == "__main__":
    port = int(os.getenv("GRADIO_SERVER_PORT") or os.getenv("PORT") or "7860")
    print(
        f"[hf_app] Starting uvicorn on 0.0.0.0:{port} (GRADIO_SERVER_PORT={os.getenv('GRADIO_SERVER_PORT')})",
        flush=True,
    )
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=port,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
