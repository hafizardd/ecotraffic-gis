"""Tests for the lossless 25 FPS HLS part pipeline, video-time accounting, and routes."""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import numpy as np
import pytest
from fastapi import FastAPI

from app.cameras.domain import CameraSource
from app.cameras.handler import router as cameras_router
from app.core.cache import DashboardGZipMiddleware
from app.core.config import settings
from app.core.errors import add_app_error_handler
from app.live.dependencies import get_live_store
from app.live.domain import (
    HlsPartMeta,
    build_hls_boxes_payload,
    render_hls_playlist,
    safe_hls_part_id,
)
from app.live.repository import reader, writer
from app.live.repository.memory import InMemoryLiveHub
from app.tracking.client.hls_buffer import DownloadedSegment, HlsSegment
from app.tracking.client.hls_splitter import (
    PTS_WRAP_SECONDS,
    SplitPart,
    parse_ts_video_pts,
    probe_ts_timing,
    pts_delta_seconds,
)
from app.tracking.domain.timeline import VideoTimeCursor, advance_video_time
from app.tracking.service.camera import Tracker, initial_state
from app.tracking.service.hls_pipeline import (
    PartPacer,
    PendingHlsPart,
    initial_hls_state,
    mark_discontinuity,
    process_hls_segment,
)


def _ts_packet_with_pts(pts_ticks: int, *, pid: int = 0x100) -> bytes:
    """Build one minimal 188-byte MPEG-TS packet carrying a video PES PTS."""
    pts = pts_ticks & ((1 << 33) - 1)
    p0 = 0x20 | (((pts >> 30) & 0x07) << 1) | 0x01
    p1 = (pts >> 22) & 0xFF
    p2 = (((pts >> 15) & 0x7F) << 1) | 0x01
    p3 = (pts >> 7) & 0xFF
    p4 = ((pts & 0x7F) << 1) | 0x01
    pes = bytes(
        [
            0x00,
            0x00,
            0x01,
            0xE0,  # video stream_id
            0x00,
            0x00,
            0x80,
            0x80,  # PTS only
            0x05,
            p0,
            p1,
            p2,
            p3,
            p4,
        ]
    )
    header = bytes([0x47, 0x40 | ((pid >> 8) & 0x1F), pid & 0xFF, 0x10])
    payload = header + pes
    return payload + b"\xff" * (188 - len(payload))


def test_ts_pts_parser_and_wraparound():
    step_ticks = int(0.04 * 90_000)  # 25 FPS = 3600 ticks
    near_wrap = (1 << 33) - 2 * step_ticks
    blob = b"".join(
        _ts_packet_with_pts((near_wrap + i * step_ticks) % (1 << 33)) for i in range(5)
    )
    pts = parse_ts_video_pts(blob)
    assert len(pts) == 5

    start_pts, duration, count = probe_ts_timing(blob, fallback_duration=2.0)
    assert count == 5
    assert start_pts == pytest.approx(near_wrap / 90_000.0, abs=1e-5)
    assert duration == pytest.approx(0.20, abs=1e-4)

    # Modular delta across 33-bit wrap stays +0.04 s instead of -95443 s.
    assert pts_delta_seconds(PTS_WRAP_SECONDS - 0.02, 0.02) == pytest.approx(
        0.04, abs=1e-5
    )


def test_playlist_rendering_and_sliding_window_discontinuity_sequence():
    hub = InMemoryLiveHub()
    base_ts = 1766650800.0
    for seq in range(1, 6):
        meta = HlsPartMeta(
            part_id=f"gen1_{seq:06d}",
            seq=seq,
            duration=2.0,
            pts_start=100.0 + (seq - 1) * 2.0,
            filmed_at=base_ts + (seq - 1) * 2.0,
            discontinuity=(seq == 3),
        )
        hub.publish_hls_part(
            "atcs_balaikota_timur",
            meta,
            f"ts-{seq}".encode(),
            f'{{"seq":{seq}}}'.encode(),
            window_seconds=6.0,
        )

    manifest = hub.get_hls_manifest("atcs_balaikota_timur")
    assert manifest is not None
    parts, disc_seq = manifest
    # 6.0 s window retains seq 3, 4, 5 (6.0 s). Because seq 3 is now index 0,
    # its discontinuity rolled off the front and incremented discontinuity_sequence.
    assert [p.seq for p in parts] == [3, 4, 5]
    assert disc_seq == 1
    assert hub.get_hls_part_ts("atcs_balaikota_timur", "gen1_000001") is None
    assert hub.get_hls_part_boxes("atcs_balaikota_timur", "gen1_000002") is None
    assert hub.get_hls_part_ts("atcs_balaikota_timur", "gen1_000003") == b"ts-3"

    playlist = render_hls_playlist(parts, discontinuity_sequence=disc_seq)
    assert "#EXT-X-MEDIA-SEQUENCE:3" in playlist
    assert "#EXT-X-DISCONTINUITY-SEQUENCE:1" in playlist
    assert "#EXT-X-DISCONTINUITY\n" not in playlist
    assert "parts/gen1_000003.ts" in playlist
    assert "#EXT-X-PROGRAM-DATE-TIME:" in playlist

    # Publishing a new discontinuity inside the window emits #EXT-X-DISCONTINUITY.
    hub.publish_hls_part(
        "atcs_balaikota_timur",
        HlsPartMeta(
            part_id="gen1_000006",
            seq=6,
            duration=2.0,
            pts_start=500.0,
            filmed_at=base_ts + 20.0,
            discontinuity=True,
        ),
        b"ts-6",
        b'{"seq":6}',
        window_seconds=8.0,
    )
    parts2, disc_seq2 = hub.get_hls_manifest("atcs_balaikota_timur") or ([], 0)
    playlist2 = render_hls_playlist(parts2, discontinuity_sequence=disc_seq2)
    assert "#EXT-X-DISCONTINUITY\n" in playlist2


def test_video_time_cursor_handles_jitter_gaps_and_restarts():
    t0 = datetime(2026, 12, 25, 8, 0, 0, tzinfo=UTC)
    cursor = VideoTimeCursor()

    cursor, vt0 = advance_video_time(cursor, t0, frame_step_seconds=0.16)
    assert vt0 == t0

    # Slight backward heuristic jitter on contiguous segment still steps forward.
    cursor, vt1 = advance_video_time(
        cursor, t0 - timedelta(milliseconds=50), frame_step_seconds=0.16
    )
    assert vt1 == t0 + timedelta(seconds=0.16)

    # Stream restart with backward timestamp jumps forward past min_gap_seconds.
    cursor, vt2 = advance_video_time(
        cursor,
        t0 - timedelta(seconds=30),
        frame_step_seconds=0.16,
        discontinuity=True,
        min_gap_seconds=6.0,
    )
    assert (vt2 - vt1).total_seconds() == pytest.approx(6.0)

    # Forward upstream gap preserves the true filmed timestamp.
    t_future = vt2 + timedelta(seconds=20)
    cursor, vt3 = advance_video_time(
        cursor,
        t_future,
        frame_step_seconds=0.16,
        discontinuity=True,
        min_gap_seconds=6.0,
    )
    assert vt3 == t_future


class _FakePartCap:
    """Synthetic 25 FPS VideoCapture yielding 50 frames per 2 s part."""

    def __init__(self, path: str) -> None:
        self._frames = int(Path(path).read_text(encoding="utf-8").strip())
        self._idx = -1
        self._opened = True

    def isOpened(self) -> bool:
        return self._opened

    def grab(self) -> bool:
        if not self._opened or self._idx + 1 >= self._frames:
            return False
        self._idx += 1
        return True

    def get(self, prop_id: int) -> float:
        if prop_id == 0:
            return self._idx * 40.0
        if prop_id == 5:
            return 25.0
        return 0.0

    def retrieve(self) -> tuple[bool, np.ndarray | None]:
        if self._idx < 0:
            return False, None
        return True, np.zeros((1080, 1920, 3), dtype=np.uint8)

    def release(self) -> None:
        self._opened = False


def _make_fake_result(frame_index: int) -> SimpleNamespace:
    # A car moves across the ROI during frames 0..3 and exits on frame 4.
    x1 = 0.25 + min(frame_index, 4) * 0.12
    inside = frame_index < 4
    box = SimpleNamespace(
        cls=[0],
        conf=[0.9],
        xyxy=[[x1 * 1920, 0.5 * 1080, (x1 + 0.08) * 1920, 0.65 * 1080]],
        id=[1],
    )
    if not inside:
        box.xyxy = [[0.01 * 1920, 0.01 * 1080, 0.05 * 1920, 0.05 * 1080]]
    return SimpleNamespace(boxes=[box])


def test_hls_pipeline_orders_parts_tracks_video_time_and_marks_gaps_and_restarts(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(settings, "TRACK_FPS", 6.25)
    monkeypatch.setattr(settings, "LIVE_MJPEG_FALLBACK", True)
    monkeypatch.setattr(settings, "TRACK_DB_FLUSH_SECONDS", 60)
    monkeypatch.setattr(settings, "SEGMENT_OBSERVATION_WINDOW_SECONDS", 60)

    hub = InMemoryLiveHub()
    saved_aggregates = []
    monkeypatch.setattr(
        "app.emissions.repository.save_aggregates",
        lambda open_db, batch: saved_aggregates.extend(batch),
    )

    call_count = {"n": 0}

    def fake_track(_detector, _frame):
        idx = call_count["n"]
        call_count["n"] += 1
        return _make_fake_result(idx % 6)

    monkeypatch.setattr("app.tracking.service.hls_pipeline.track", fake_track)

    detector = SimpleNamespace(
        camera_id="atcs_balaikota_timur",
        vehicle_classes={0: "car", 1: "motorcycle", 2: "bus", 3: "truck"},
        category_mapping={
            "car": "car",
            "motorcycle": "motorcycle",
            "bus": "bus",
            "truck": "truck",
        },
        confidence_threshold=0.25,
    )
    camera = CameraSource(
        id=uuid.uuid4(),
        camera_id="atcs_balaikota_timur",
        stream_url="https://cam.test/playlist.m3u8",
        referer=None,
    )

    @contextmanager
    def unused_db():
        yield SimpleNamespace()

    tracker = Tracker(camera=camera, detector=detector, live=hub, open_db=unused_db)
    tracker_state = initial_state()
    hls_state = initial_hls_state(generation="testgen1")
    pacer = PartPacer(hub, camera.camera_id, pace=False)
    fake_cv2 = SimpleNamespace(VideoCapture=_FakePartCap)

    def make_splitter(pts_origin: float, count: int = 5):
        def _split(src: Path, out_dir: Path, **_kwargs) -> list[SplitPart]:
            out_dir.mkdir(parents=True, exist_ok=True)
            created = []
            for idx in range(count):
                part_path = out_dir / f"part_{idx:03d}.ts"
                part_path.write_text("50", encoding="utf-8")
                created.append(
                    SplitPart(
                        path=part_path,
                        pts_start=pts_origin + idx * 2.0,
                        duration=2.0,
                        frame_count=50,
                    )
                )
            return created

        return _split

    # Feed 7 consecutive 10 s chunks (= 70 s of video) in milliseconds of wall time:
    # video-time emission accounting must flush at least one 60 s aggregate window!
    base_filmed = datetime(2026, 12, 25, 8, 0, 0, tzinfo=UTC).timestamp()
    for chunk_idx in range(7):
        raw_chunk = tmp_path / f"chunk_{chunk_idx}.ts"
        raw_chunk.write_bytes(b"raw")
        downloaded = DownloadedSegment(
            segment=HlsSegment(
                seq=100 + chunk_idx,
                duration=10.0,
                url=f"https://cam.test/seg_{100 + chunk_idx}.ts",
            ),
            path=raw_chunk,
            filmed_start=base_filmed + chunk_idx * 10.0,
            gap_segments=0,
        )
        tracker_state, hls_state, published = process_hls_segment(
            tracker,
            tracker_state,
            hls_state,
            downloaded,
            pacer,
            cv2_module=fake_cv2,
            splitter=make_splitter(1000.0 + chunk_idx * 10.0),
        )
        assert published == 5
        assert not raw_chunk.exists()

    # 70 s of video crosses a 60 s boundary -> aggregate persisted purely in video time.
    assert len(saved_aggregates) >= 1
    assert saved_aggregates[0].period_start == datetime(
        2026, 12, 25, 8, 0, 0, tzinfo=UTC
    )
    assert saved_aggregates[0].sample_count >= 350

    # Verify sliding 60 s window and part order.
    manifest = hub.get_hls_manifest(camera.camera_id)
    assert manifest is not None
    parts, _ = manifest
    assert [p.seq for p in parts] == list(range(6, 36))
    assert all(not p.discontinuity for p in parts)

    # Verify box JSON payload matches the last published part.
    last_boxes_raw = hub.get_hls_part_boxes(camera.camera_id, parts[-1].part_id)
    assert last_boxes_raw is not None
    last_boxes = json.loads(last_boxes_raw)
    assert last_boxes["part_id"] == parts[-1].part_id
    assert len(last_boxes["frames"]) in (12, 13)
    assert last_boxes["frames"][0]["t"] >= 0.0
    assert "occupancy" in last_boxes["frames"][0]

    # Fallback MJPEG snapshot was also updated with filming timestamp.
    snap_bytes, pub_at, cap_at = hub.get_snapshot(camera.camera_id)
    assert snap_bytes is not None and pub_at is not None and cap_at is not None

    # Now simulate an upstream gap + stream restart (PTS resets to 10.0, filmed_at rolls back).
    gap_chunk = tmp_path / "gap.ts"
    gap_chunk.write_bytes(b"raw")
    hls_state = mark_discontinuity(hls_state)
    tracker_state, hls_state, published = process_hls_segment(
        tracker,
        tracker_state,
        hls_state,
        DownloadedSegment(
            segment=HlsSegment(seq=1, duration=4.0, url="https://cam.test/seg_1.ts"),
            path=gap_chunk,
            filmed_start=base_filmed,  # rolled back!
            gap_segments=2,
        ),
        pacer,
        cv2_module=fake_cv2,
        splitter=make_splitter(10.0, count=2),
    )
    assert published == 2
    parts_after, _ = hub.get_hls_manifest(camera.camera_id) or ([], 0)
    assert parts_after[-2].discontinuity is True
    assert parts_after[-1].discontinuity is False


def test_pacer_overflow_drops_oldest_and_marks_discontinuity():
    hub = InMemoryLiveHub()
    pacer = PartPacer(hub, "atcs_balaikota_timur", pace=True, max_queued=3)
    # Enqueue directly without starting the thread so overflow logic is deterministic.
    pacer._thread = SimpleNamespace(is_alive=lambda: True)  # type: ignore[assignment]
    for seq in range(1, 6):
        meta = HlsPartMeta(
            part_id=f"g_{seq:06d}",
            seq=seq,
            duration=2.0,
            pts_start=seq * 2.0,
            filmed_at=1766650800.0 + seq * 2.0,
        )
        pacer.enqueue(PendingHlsPart(meta=meta, ts_bytes=b"x", boxes_json=b"{}"))

    assert [item.meta.seq for item in pacer._queue] == [3, 4, 5]
    assert pacer._queue[0].meta.discontinuity is True
    assert pacer._queue[1].meta.discontinuity is False


@pytest.mark.asyncio
async def test_hls_routes_headers_gzip_and_error_handling(monkeypatch):
    monkeypatch.setattr(settings, "TRACK_CAMS", "atcs_balaikota_timur")
    monkeypatch.setattr(settings, "LIVE_HLS_ENABLED", True)

    hub = InMemoryLiveHub()
    app = FastAPI()
    add_app_error_handler(app)
    app.add_middleware(DashboardGZipMiddleware, minimum_size=100)
    app.include_router(cameras_router)
    app.dependency_overrides[get_live_store] = lambda: hub

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # Before any part is published -> 503 with no-store.
        not_ready = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8"
        )
        assert not_ready.status_code == 503
        assert not_ready.headers["cache-control"] == "no-store"

        meta = HlsPartMeta(
            part_id="abc12345_000001",
            seq=1,
            duration=2.0,
            pts_start=100.0,
            filmed_at=1766650800.0,
        )
        boxes_payload = build_hls_boxes_payload(
            camera_id="atcs_balaikota_timur",
            meta=meta,
            width=1920,
            height=1080,
            roi=[(0.1, 0.2), (0.8, 0.2), (0.8, 0.9)],
            frames=[
                {
                    "t": 0.0,
                    "occupancy": {"car": 2, "motorcycle": 1, "bus": 0, "truck": 0},
                    "boxes": [
                        {
                            "id": i,
                            "cls": "car",
                            "conf": 0.9,
                            "x1": 0.1,
                            "y1": 0.2,
                            "x2": 0.3,
                            "y2": 0.4,
                            "inside_roi": True,
                        }
                        for i in range(15)
                    ],
                }
            ],
        )
        hub.publish_hls_part(
            "atcs_balaikota_timur",
            meta,
            b"T" * 2048,
            json.dumps(boxes_payload).encode(),
        )

        pl = await client.get("/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8")
        assert pl.status_code == 200
        assert pl.headers["cache-control"] == "public, max-age=1"
        assert pl.headers["content-type"].startswith("application/vnd.apple.mpegurl")
        assert "parts/abc12345_000001.ts" in pl.text

        ts = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/parts/abc12345_000001.ts"
        )
        assert ts.status_code == 200
        assert ts.headers["cache-control"] == "public, max-age=60, immutable"
        assert ts.headers["content-type"] == "video/MP2T"
        assert "content-encoding" not in ts.headers
        assert ts.content == b"T" * 2048

        boxes = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/parts/abc12345_000001.json"
        )
        assert boxes.status_code == 200
        assert boxes.headers["cache-control"] == "public, max-age=60, immutable"
        assert boxes.headers["content-encoding"] == "gzip"
        assert boxes.json()["part_id"] == "abc12345_000001"

        # Missing part and invalid part IDs return 404 with no-store.
        missing = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/parts/unknown_000099.ts"
        )
        assert missing.status_code == 404
        assert missing.headers["cache-control"] == "no-store"

        bad = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/parts/bad.name.ts"
        )
        assert bad.status_code == 404
        assert bad.headers["cache-control"] == "no-store"

        # Unknown camera -> 404.
        unknown_cam = await client.get("/api/cameras/other_cam/hls/playlist.m3u8")
        assert unknown_cam.status_code == 404

        # Feature kill-switch disables HLS endpoints cleanly.
        monkeypatch.setattr(settings, "LIVE_HLS_ENABLED", False)
        disabled = await client.get(
            "/api/cameras/atcs_balaikota_timur/hls/playlist.m3u8"
        )
        assert disabled.status_code == 503
        assert disabled.headers["cache-control"] == "no-store"


def test_safe_hls_part_id_guard():
    assert safe_hls_part_id("abc123_000042") == "abc123_000042"
    assert safe_hls_part_id("../secret") is None
    assert safe_hls_part_id("part.ts") is None
    assert safe_hls_part_id("") is None


@pytest.mark.asyncio
async def test_redis_hls_part_writer_and_reader_roundtrip():
    store: dict[str, bytes] = {}

    class SyncFakeRedis:
        def get(self, key: str) -> bytes | None:
            return store.get(key)

        def setex(self, key: str, _ttl: int, value: bytes) -> None:
            store[key] = value

        def delete(self, *keys: str) -> None:
            for key in keys:
                store.pop(key, None)

    class AsyncFakeRedis:
        async def get(self, key: str) -> bytes | None:
            return store.get(key)

    meta1 = HlsPartMeta("g1_000001", 1, 2.0, 10.0, 1766650800.0)
    meta2 = HlsPartMeta("g1_000002", 2, 2.0, 12.0, 1766650802.0, discontinuity=True)
    meta3 = HlsPartMeta("g1_000003", 3, 2.0, 14.0, 1766650804.0)

    sync_redis = SyncFakeRedis()
    for meta in (meta1, meta2, meta3):
        writer.publish_hls_part(
            sync_redis,  # type: ignore[arg-type]
            "cam1",
            meta,
            f"ts-{meta.seq}".encode(),
            f'{{"seq":{meta.seq}}}'.encode(),
            window_seconds=4.0,
        )

    async_redis = AsyncFakeRedis()
    manifest = await reader.get_hls_manifest(async_redis, "cam1")  # type: ignore[arg-type]
    assert manifest is not None
    parts, disc_seq = manifest
    assert [p.seq for p in parts] == [2, 3]
    assert disc_seq == 1
    assert await reader.get_hls_part_ts(async_redis, "cam1", "g1_000001") is None  # type: ignore[arg-type]
    assert await reader.get_hls_part_ts(async_redis, "cam1", "g1_000002") == b"ts-2"  # type: ignore[arg-type]
    assert (
        await reader.get_hls_part_boxes(async_redis, "cam1", "g1_000003")
        == b'{"seq":3}'  # type: ignore[arg-type]
    )
