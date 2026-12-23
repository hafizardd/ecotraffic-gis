import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from sqlalchemy.dialects import postgresql

from app.cameras import domain
from app.cameras.repository import CameraRepository
from app.cameras.service import CameraService
from app.core.config import settings


def test_safe_live_filename_accepts_hls_segments():
    assert domain.safe_live_filename("chunklist.m3u8") == "chunklist.m3u8"
    assert domain.safe_live_filename("seg-123.ts") == "seg-123.ts"
    assert domain.safe_live_filename("https://up.example/x/seg.m4s?k=1") == "seg.m4s"


def test_safe_live_filename_rejects_traversal_and_unknown_ext():
    assert domain.safe_live_filename("../etc/passwd") is None
    assert domain.safe_live_filename("a/b.ts") == "b.ts"  # basename only
    assert domain.safe_live_filename("evil.exe") is None
    assert domain.safe_live_filename("") is None


def test_rewrite_playlist_points_segments_at_proxy():
    upstream = (
        "#EXTM3U\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=800000\n"
        "chunklist.m3u8\n"
        '#EXT-X-KEY:METHOD=AES-128,URI="key.key"\n'
    )
    body = domain.rewrite_playlist(upstream, "atcs_balaikota_timur")
    assert "/api/cameras/atcs_balaikota_timur/live/chunklist.m3u8" in body
    assert 'URI="/api/cameras/atcs_balaikota_timur/live/key.key"' in body
    assert "chunklist.m3u8\n" not in body.replace(
        "/api/cameras/atcs_balaikota_timur/live/chunklist.m3u8", ""
    )


def test_rewrite_playlist_rewrites_media_segments():
    body = domain.rewrite_playlist(
        "#EXTM3U\n#EXTINF:10,\nmedia_w1_123.ts\n",
        "atcs_balaikota_timur",
    )
    assert body.endswith("/api/cameras/atcs_balaikota_timur/live/media_w1_123.ts\n")


def test_live_allowlist_matches_track_cams(monkeypatch):
    monkeypatch.setattr(settings, "TRACK_CAMS", "atcs_balaikota_timur")
    assert domain.is_live_cam("atcs_balaikota_timur", settings.track_cams_list) is True
    assert domain.is_live_cam("atcs_mirota", settings.track_cams_list) is False


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _CameraDB:
    def __init__(self, rows):
        self._rows = rows
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)
        return _Rows(self._rows)


@pytest.mark.asyncio
async def test_get_cameras_returns_only_the_tracked_camera(monkeypatch):
    monkeypatch.setattr(settings, "TRACK_CAMS", "atcs_balaikota_timur")
    moment = datetime(2026, 9, 10, 0, 0, tzinfo=UTC)
    camera = SimpleNamespace(
        id=uuid.uuid4(),
        name="Simpang Balaikota View Timur",
        camera_id="atcs_balaikota_timur",
        stream_url="https://up.example/live.m3u8",
        is_active=True,
        data_source="LIVE",
        status="active",
        failure_count=0,
        last_sample_at=moment,
        last_success_at=moment,
        last_error_at=None,
        created_at=moment,
    )
    db = _CameraDB([(camera, {"coordinates": [110.37, -7.79]})])

    collection = await CameraService(CameraRepository(db), None, None).list_cameras()

    assert len(collection.features) == 1
    assert collection.features[0].properties.camera_id == "atcs_balaikota_timur"
    sql = str(
        db.statements[0].compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )
    assert "'atcs_balaikota_timur'" in sql
