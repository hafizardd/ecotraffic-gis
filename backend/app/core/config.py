from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    DATABASE_URL: str = ""
    DATABASE_URL_SYNC: str = ""
    DATABASE_NAME: str = "ecotraffic"
    DATABASE_USER: str = "postgres"
    DATABASE_PASSWORD: str = ""

    REDIS_URL: str = ""

    DEPLOY_MODE: str = (
        "full"  # "full" (Redis + workers) or "lite" (no Redis/workers, free hosting)
    )
    EMBEDDED_TRACKER: bool = (
        False  # Run YOLO ByteTrack worker in-process (auto-enabled on HF Spaces)
    )
    DEBUG: bool = False
    SECRET_KEY: str = "changeme"
    INTERNAL_API_SECRET: str = ""
    CORS_ORIGINS: str = "http://localhost:3000"
    MAX_WS_CONNECTIONS: int = Field(default=200, gt=0)
    TORCH_NUM_THREADS: int = Field(default=2, gt=0)

    YOLO_MODEL_PATH: str = "yolo/best100.pt"
    YOLO_DEVICE: str = "auto"
    YOLO_IMAGE_SIZE: int = Field(default=416, gt=0)
    CONFIDENCE_THRESHOLD: float = Field(default=0.25, ge=0.0, le=1.0)
    # Source HLS is 25 fps (40 ms/frame); 6.25 = 25/4 samples cleanly every 160 ms
    # (6.0 quantizes to 200 ms = 5.0 fps, leaving no margin before motorcycles are lost).
    TRACK_FPS: float = Field(default=6.25, gt=0)
    TRACK_CAMS: str = "atcs_balaikota_timur"
    TRACK_FLOW_MIN_FRAMES: int = Field(default=3, gt=0)
    TRACK_FLOW_EXIT_FRAMES: int = Field(default=5, gt=0)
    # Share of the frame a vehicle must cross to count, so parked ones never do.
    TRACK_FLOW_MIN_TRAVEL: float = Field(default=0.1, ge=0.0, le=1.0)
    TRACK_DB_FLUSH_SECONDS: int = Field(default=60, gt=0)
    TRACK_SNAPSHOT_TTL_SECONDS: int = Field(default=180, gt=0)
    # Annotated MJPEG display stream: the tracking worker writes annotated
    # JPEGs to tracks:snapshot:{id}; the /tracked.mjpg endpoint polls that key.
    STREAM_JPEG_QUALITY: int = Field(default=70, ge=1, le=100)
    # Full HD at 6 fps costs every viewer about 1 MB/s; 960 px costs about a third.
    STREAM_MAX_WIDTH: int = Field(default=960, gt=0)
    STREAM_FPS: float = Field(default=6.25, gt=0)
    # 25 FPS browser-overlaid HLS stream: cuts downloaded upstream chunks into
    # short lossless .ts parts + per-part box JSON files kept in a sliding window.
    LIVE_HLS_ENABLED: bool = True
    LIVE_HLS_PART_SECONDS: float = Field(default=2.0, gt=0)
    LIVE_HLS_WINDOW_SECONDS: float = Field(default=60.0, gt=0)
    # Keep updating annotated MJPEG snapshots alongside HLS during rollout and
    # as a fallback for slow connections or browsers without HLS playback.
    LIVE_MJPEG_FALLBACK: bool = True

    STREAM_REFERER: str = "https://cctv.jogjakota.go.id/"

    # Legacy global interval retained for standalone CV utilities and existing
    # deployments. Camera scheduling now uses the priority-specific settings.
    DATA_FRESH_THRESHOLD_SECONDS: int = Field(default=30, ge=0)
    DATA_AGING_THRESHOLD_SECONDS: int = Field(default=90, ge=0)

    # Retained: still used by tracker capture + on-demand JPEG path.
    FRAME_CAPTURE_OPEN_TIMEOUT_SECONDS: int = Field(default=10, gt=0)
    FRAME_CAPTURE_READ_TIMEOUT_SECONDS: int = Field(default=10, gt=0)
    FRAME_FFMPEG_TIMEOUT_SECONDS: int = Field(default=30, gt=0)
    INFERENCE_FRAME_MAX_BYTES: int = Field(default=2_000_000, gt=0)
    # Segments downloaded at the same time: one connection to the upstream CCTV
    # server (~2.4 Mbps) is slower than the stream (~4.1 Mbps).
    HLS_PREFETCH_WORKERS: int = Field(default=3, ge=1)
    # Connections per segment, each fetching a byte range. On one connection a 10 s
    # segment takes ~20 s, all of it added to the live delay. 1 turns ranges off.
    HLS_SEGMENT_CONNECTIONS: int = Field(default=4, ge=1, le=8)
    # Number of tail segments to enqueue on stream open, decoupled from download
    # workers so playback starts near the live edge instead of 3 chunks behind.
    HLS_PREFETCH_START_SEGMENTS: int = Field(default=1, ge=1)
    HLS_SEGMENT_TIMEOUT_SECONDS: float = Field(default=30.0, gt=0)

    # Short-TTL in-memory cache for read-only dashboard JSON endpoints.
    DASHBOARD_CACHE_TTL_SECONDS: float = Field(default=15.0, ge=0)
    # After the TTL, serve the old response this long while refreshing it.
    DASHBOARD_CACHE_STALE_SECONDS: float = Field(default=300.0, ge=0)
    DASHBOARD_CACHE_MAX_ENTRIES: int = Field(default=256, gt=0)

    LATEST_EMISSION_STATE_TTL_SECONDS: int = Field(default=3600, gt=0)
    # Minimum seconds between live camera emission pushes to browsers.
    LIVE_EMISSION_PUBLISH_SECONDS: float = Field(default=1.0, ge=0)

    SEGMENT_OBSERVATION_WINDOW_SECONDS: int = Field(default=60, gt=0)
    SEGMENT_MAPPING_CACHE_TTL_SECONDS: int = Field(default=300, gt=0)
    SEGMENT_LATEST_STATE_TTL_SECONDS: int = Field(default=3600, gt=0)
    # The tracker reconciles closed windows into the analytics ledger right after it
    # stores an observation, so Emisi/Kendaraan/Riwayat fill without Celery beat
    # (embedded tracker, Hugging Face Spaces). Beat stays a harmless backup.
    SEGMENT_INLINE_RECONCILE: bool = True

    # Bang Jo assistant (Groq, OpenAI-compatible). Answers are always
    # LLM-authored markdown; when the model is unavailable the route returns a
    # retryable 502 instead of a synthesized fallback.
    GROQ_API_KEY: str | None = None
    BANGJO_MODEL: str = "openai/gpt-oss-120b"
    BANGJO_BASE_URL: str = "https://api.groq.com/openai/v1/chat/completions"
    # Generous so a reasoning-capable model still has room after hidden thinking.
    # The effective output allowance is lowered automatically to keep
    # input + output under BANGJO_REQUEST_TOKEN_LIMIT.
    BANGJO_MAX_TOKENS: int = Field(default=2048, gt=0)
    # Groq's free tier counts prompt tokens AND requested max_tokens against the
    # per-minute limit, which is also a hard per-request ceiling (HTTP 413).
    BANGJO_REQUEST_TOKEN_LIMIT: int = Field(default=8000, gt=0)
    BANGJO_TIMEOUT_SECONDS: float = Field(default=30.0, gt=0)
    BANGJO_DEBUG_RAW: bool = False
    # Kill-switch for the project-knowledge scope: off = decline project-shaped
    # questions instead of answering them from static knowledge.
    BANGJO_META_SCOPE_ENABLED: bool = True

    # Groq reasoning controls. Leave both unset for a plain instruct model (the
    # recommended default): there is no chain-of-thought to leak. For a
    # reasoning-capable Groq model set BANGJO_REASONING_FORMAT="hidden" (or
    # "parsed" to keep the trace in a separate field for logging) and a
    # model-appropriate BANGJO_REASONING_EFFORT. "hidden" suppresses the
    # reasoning text but the model may still spend tokens reasoning internally.
    BANGJO_REASONING_FORMAT: str | None = None
    BANGJO_REASONING_EFFORT: str | None = None

    # Optional secondary model/provider. When set, a single retryable failure
    # (429/5xx/timeout) on the primary is retried once here before failing.
    # Base URL/key default to the primary Groq provider.
    BANGJO_FALLBACK_MODEL: str | None = None
    BANGJO_FALLBACK_BASE_URL: str | None = None
    BANGJO_FALLBACK_API_KEY: str | None = None

    BANGJO_CACHE_TTL_SECONDS: int = Field(default=300, gt=0)

    # Deployments may define settings for adjacent services; they should not
    # prevent this application from starting when those keys are unrelated.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def cors_origins_list(self) -> list[str]:
        return [
            origin.strip().rstrip("/")
            for origin in self.CORS_ORIGINS.split(",")
            if origin.strip()
        ]

    @property
    def track_cams_list(self) -> list[str]:
        return [c.strip() for c in self.TRACK_CAMS.split(",") if c.strip()]

    @property
    def fact_stale_after_seconds(self) -> int:
        return max(
            self.DATA_AGING_THRESHOLD_SECONDS,
            self.SEGMENT_OBSERVATION_WINDOW_SECONDS * 3,
        )

    @property
    def is_lite_mode(self) -> bool:
        import os

        return self.DEPLOY_MODE.strip().lower() == "lite" or bool(os.getenv("VERCEL"))

    @property
    def should_run_embedded_tracker(self) -> bool:
        import os

        if os.getenv("VERCEL"):
            return False
        return self.EMBEDDED_TRACKER or bool(os.getenv("SPACE_ID"))


settings = Settings()
