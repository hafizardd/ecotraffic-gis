from fastapi.testclient import TestClient
from sqlalchemy.pool import NullPool

from app.core import database
from app.core.config import settings
from app.main import app


def test_get_engine_uses_null_pool_and_disables_statement_cache_on_vercel(monkeypatch):
    captured = {}

    class DummyEngine:
        sync_engine = object()

    def fake_create_async_engine(url, **kwargs):
        captured["url"] = url
        captured["kwargs"] = kwargs
        return DummyEngine()

    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setattr(database, "create_async_engine", fake_create_async_engine)
    monkeypatch.setattr(database, "instrument_engine", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(
        settings,
        "DATABASE_URL",
        "postgresql+asyncpg://user:pass@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres",
    )

    # Uncached, so the fake engine never becomes the shared one.
    database.get_engine.__wrapped__()

    assert captured["kwargs"]["poolclass"] is NullPool
    assert "pool_pre_ping" not in captured["kwargs"]
    assert captured["kwargs"]["connect_args"] == {"statement_cache_size": 0}


def test_unhandled_exception_preserves_cors_for_allowed_origin(monkeypatch):
    monkeypatch.setattr(
        settings, "CORS_ORIGINS", "https://ecotraffic-gis.hafizardi4.workers.dev"
    )

    @app.get("/_test_boom")
    async def _test_boom():
        raise RuntimeError("boom")

    client = TestClient(app, raise_server_exceptions=False)
    allowed = client.get(
        "/_test_boom",
        headers={"Origin": "https://ecotraffic-gis.hafizardi4.workers.dev"},
    )
    assert allowed.status_code == 500
    assert (
        allowed.headers.get("access-control-allow-origin")
        == "https://ecotraffic-gis.hafizardi4.workers.dev"
    )
    assert allowed.json() == {"detail": "Internal Server Error"}

    disallowed = client.get(
        "/_test_boom",
        headers={"Origin": "https://evil.example"},
    )
    assert disallowed.status_code == 500
    assert "access-control-allow-origin" not in disallowed.headers
