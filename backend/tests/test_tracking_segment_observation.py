"""Segment observation writes from the tracking worker (LIVE/track cameras)."""

import uuid
from contextlib import contextmanager
from datetime import UTC, datetime
from types import SimpleNamespace

from app.emissions.repository import SyncEmissionRepository
from app.segments.domain import CameraSegmentMapping
from app.tracking.service.flow import FlowService

CAPTURED_AT = datetime(2026, 9, 8, 10, 0, tzinfo=UTC)
MAPPING = CameraSegmentMapping("atcs_balaikota_timur", "SEG-0137", "main")
OCCUPANCY = {"car": 2, "motorcycle": 5, "bus": 0, "truck": 1}


class FakeSession:
    def __init__(self, segment_id, fail=False):
        self.segment_id = segment_id
        self.fail = fail
        self.added = []
        self.executed = 0

    def execute(self, *args, **kwargs):
        self.executed += 1
        return SimpleNamespace(scalar_one=lambda: SimpleNamespace(id=self.segment_id))

    def add(self, row):
        self.added.append(row)

    def flush(self):
        if self.fail:
            raise RuntimeError("db down")


@contextmanager
def fake_db(session):
    yield session


def _flow_service(session_factory, mappings=(MAPPING,)):
    segments = SimpleNamespace(list_active_mappings=lambda: list(mappings))
    return FlowService(segments, SyncEmissionRepository(session_factory), None)


def test_persist_writes_flow_observation_with_measured_duration():
    segment_id = uuid.uuid4()
    session = FakeSession(segment_id)

    status = _flow_service(lambda: fake_db(session)).store(
        "atcs_balaikota_timur", str(uuid.uuid4()), OCCUPANCY, CAPTURED_AT, 60.5
    )

    assert status == "observation_stored"
    assert len(session.added) == 1
    row = session.added[0]
    assert row.camera_identifier == "atcs_balaikota_timur"
    assert row.lane_or_stream_id == "main"
    assert row.road_segment_id == segment_id
    assert row.vehicle_count_semantics == "interval_count"
    assert row.observation_duration_seconds == 60.5
    assert row.raw_detected_count == {
        "car": 2.0,
        "motorcycle": 5.0,
        "bus": 0.0,
        "truck": 1.0,
    }


def test_persist_zero_flow_still_writes():
    session = FakeSession(uuid.uuid4())

    status = _flow_service(lambda: fake_db(session)).store(
        "atcs_balaikota_timur",
        str(uuid.uuid4()),
        {"car": 0, "motorcycle": 0, "bus": 0, "truck": 0},
        CAPTURED_AT,
        60,
    )

    assert status == "observation_stored"
    assert len(session.added) == 1


def test_persist_without_mapping_skips_db():
    called = []
    service = _flow_service(
        lambda: called.append(True) or fake_db(FakeSession(uuid.uuid4())), mappings=()
    )

    status = service.store("unknown_cam", str(uuid.uuid4()), OCCUPANCY, CAPTURED_AT, 60)

    assert status == "no_mapping"
    assert called == []


def test_persist_db_failure_returns_failed():
    session = FakeSession(uuid.uuid4(), fail=True)

    status = _flow_service(lambda: fake_db(session)).store(
        "atcs_balaikota_timur", str(uuid.uuid4()), OCCUPANCY, CAPTURED_AT, 60
    )

    assert status == "failed"
