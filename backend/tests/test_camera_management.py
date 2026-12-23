import uuid
from contextlib import contextmanager
from types import SimpleNamespace

from app.cameras.domain import CameraSource
from app.cameras.repository import SyncCameraRepository


class _FakeResult:
    def __init__(self, camera):
        self.camera = camera

    def scalars(self):
        return self

    def first(self):
        return self.camera


class _FakeSession:
    def __init__(self, camera):
        self.camera = camera
        self.executed = False

    def execute(self, _statement):
        self.executed = True
        return _FakeResult(self.camera)


def _repository(camera):
    session = _FakeSession(camera)

    @contextmanager
    def fake_get_sync_db():
        yield session

    return SyncCameraRepository(fake_get_sync_db), session


def test_get_active_camera_source_returns_detached_processing_data():
    database_id = uuid.uuid4()
    record = SimpleNamespace(
        id=database_id,
        camera_id="camera-12",
        stream_url="https://example.test/camera-12/playlist.m3u8",
        referer="https://example.test/",
        is_active=True,
    )
    repository, session = _repository(record)

    source = repository.get_active_source("camera-12")

    assert session.executed is True
    assert source == CameraSource(
        id=database_id,
        camera_id="camera-12",
        stream_url="https://example.test/camera-12/playlist.m3u8",
        referer="https://example.test/",
    )


def test_get_active_camera_source_rejects_inactive_camera():
    record = SimpleNamespace(
        id=uuid.uuid4(),
        camera_id="camera-12",
        stream_url="https://example.test/camera-12/playlist.m3u8",
        referer=None,
        is_active=False,
    )
    repository, _ = _repository(record)

    assert repository.get_active_source("camera-12") is None


def test_get_active_camera_source_returns_none_when_missing():
    repository, _ = _repository(None)

    assert repository.get_active_source("missing") is None
