"""Tests for parallel HLS segment prefetching."""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.tracking.client.hls_buffer import (
    HlsPrefetchCapture,
    HlsSegment,
    _estimate_segment_starts,
    is_hls_url,
    parse_master_playlist,
    parse_media_playlist,
)


def test_is_hls_url():
    assert is_hls_url("https://cctv.example/atcs/cam.stream/playlist.m3u8")
    assert is_hls_url("http://127.0.0.1:8080/live/index.M3U8?token=1")
    assert not is_hls_url("/tmp/sample.mp4")
    assert not is_hls_url("rtsp://camera.local/stream")
    assert not is_hls_url("https://cctv.example/snapshot.jpg")


def test_parse_master_and_media_playlists():
    master = (
        "#EXTM3U\n"
        "#EXT-X-VERSION:3\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=3400000,RESOLUTION=1920x1080\n"
        "chunklist_w123.m3u8\n"
    )
    child = parse_master_playlist(master, "https://cam.test/atcs/playlist.m3u8")
    assert child == "https://cam.test/atcs/chunklist_w123.m3u8"

    media = (
        "#EXTM3U\n"
        "#EXT-X-VERSION:3\n"
        "#EXT-X-TARGETDURATION:10\n"
        "#EXT-X-MEDIA-SEQUENCE:969\n"
        "#EXTINF:10.0,\n"
        "media_w123_969.ts\n"
        "#EXTINF:9.8,\n"
        "media_w123_970.ts\n"
    )
    parsed = parse_media_playlist(media, child)
    assert parsed.target_duration == 10.0
    assert [(s.seq, s.duration, s.url) for s in parsed.segments] == [
        (969, 10.0, "https://cam.test/atcs/media_w123_969.ts"),
        (970, 9.8, "https://cam.test/atcs/media_w123_970.ts"),
    ]


class _FakeSegmentCap:
    """Decodes a synthetic segment file containing ``<seg_id>:<frame_count>``."""

    def __init__(self, path: str) -> None:
        raw = Path(path).read_text(encoding="utf-8").strip()
        seg_id, count = raw.split(":")
        self._seg_id = int(seg_id)
        self._count = int(count)
        self._index = -1
        self._opened = True

    def isOpened(self) -> bool:
        return self._opened

    def grab(self) -> bool:
        if not self._opened or self._index + 1 >= self._count:
            return False
        self._index += 1
        return True

    def get(self, prop_id: int) -> float:
        if prop_id == 0:  # CAP_PROP_POS_MSEC
            return self._index * 40.0
        if prop_id == 5:  # CAP_PROP_FPS
            return 25.0
        return 0.0

    def retrieve(self) -> tuple[bool, tuple[int, int] | None]:
        if self._index < 0:
            return False, None
        return True, (self._seg_id, self._index)

    def release(self) -> None:
        self._opened = False


def test_prefetch_downloads_in_parallel_and_preserves_order_and_timestamps():
    referers: list[str | None] = []
    active = 0
    max_active = 0
    lock = threading.Lock()
    playlist_state = {
        "media": (
            "#EXTM3U\n"
            "#EXT-X-TARGETDURATION:1\n"
            "#EXT-X-MEDIA-SEQUENCE:10\n"
            "#EXTINF:0.12,\n"
            "seg_10.ts\n"
            "#EXTINF:0.12,\n"
            "seg_11.ts\n"
            "#EXTINF:0.12,\n"
            "seg_12.ts\n"
        )
    }

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            nonlocal active, max_active
            referers.append(self.headers.get("Referer"))
            if self.path == "/playlist.m3u8":
                body = b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nchunklist.m3u8\n"
                self._send(200, body)
            elif self.path == "/chunklist.m3u8":
                self._send(200, playlist_state["media"].encode())
            elif self.path.startswith("/seg_") and self.path.endswith(".ts"):
                with lock:
                    active += 1
                    max_active = max(max_active, active)
                try:
                    time.sleep(0.2)
                    seg_num = int(self.path.removeprefix("/seg_").removesuffix(".ts"))
                    self._send(200, f"{seg_num}:3".encode())
                finally:
                    with lock:
                        active -= 1
            else:
                self._send(404, b"not found")

        def _send(self, code: int, body: bytes) -> None:
            self.send_response(code)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/playlist.m3u8"
    fake_cv2 = SimpleNamespace(VideoCapture=_FakeSegmentCap)

    cap = HlsPrefetchCapture(
        fake_cv2,
        url,
        "https://cctv.jogjakota.go.id/",
        workers=3,
        start_segments=3,
        open_timeout=5.0,
        segment_timeout=5.0,
    )
    tmpdir = cap._tmpdir
    try:
        started = time.monotonic()
        assert cap.start() is True

        frames = []
        positions = []
        for _ in range(9):
            assert cap.grab() is True
            positions.append(cap.get(0))
            ok, frame = cap.retrieve()
            assert ok is True
            frames.append(frame)

        elapsed = time.monotonic() - started
        # 3 segments x 0.2s each would take >=0.6s sequentially; parallel finishes faster.
        assert max_active >= 2
        assert elapsed < 0.55
        assert frames == [
            (10, 0),
            (10, 1),
            (10, 2),
            (11, 0),
            (11, 1),
            (11, 2),
            (12, 0),
            (12, 1),
            (12, 2),
        ]
        # Continuous 40 ms steps across all 3 consecutive segments.
        assert positions == pytest.approx([i * 40.0 for i in range(9)])
        assert all(r == "https://cctv.jogjakota.go.id/" for r in referers)

        # Now jump sequence from 12 -> 14 (segment 13 skipped): timestamp must jump.
        playlist_state["media"] = (
            "#EXTM3U\n"
            "#EXT-X-TARGETDURATION:1\n"
            "#EXT-X-MEDIA-SEQUENCE:14\n"
            "#EXTINF:0.12,\n"
            "seg_14.ts\n"
        )
        assert cap.grab() is True
        jumped_pos = cap.get(0)
        ok, frame = cap.retrieve()
        assert ok is True and frame == (14, 0)
        # 360 ms (end of seg 12) + 120 ms (skipped seg 13) = 480 ms.
        assert jumped_pos == pytest.approx(480.0)
    finally:
        cap.release()
        server.shutdown()
        server.server_close()

    assert not tmpdir.exists()


def test_estimate_segment_starts_handles_initial_poll_and_program_date_time():
    segments = [
        HlsSegment(seq=10, duration=10.0, url="https://cam.test/seg_10.ts"),
        HlsSegment(seq=11, duration=10.0, url="https://cam.test/seg_11.ts"),
    ]
    # Initial connect: newest segment ended ~half a duration ago (995.0),
    # so seg_11 started at 985.0 and seg_10 started at 975.0.
    initial = _estimate_segment_starts(
        segments, observed_at=1000.0, initial=True, poll_interval=1.5
    )
    assert initial == pytest.approx([975.0, 985.0])

    # Subsequent poll: newest segment appeared within the last poll interval (~999.25).
    polled = _estimate_segment_starts(
        [segments[1]], observed_at=1000.0, initial=False, poll_interval=1.5
    )
    assert polled == pytest.approx([989.25])

    # Explicit #EXT-X-PROGRAM-DATE-TIME overrides the heuristic.
    explicit_start = datetime(2026, 12, 25, 6, 39, 32, tzinfo=UTC).timestamp()
    explicit = _estimate_segment_starts(
        [
            HlsSegment(
                seq=12,
                duration=8.04,
                url="https://cam.test/seg_12.ts",
                program_date_time=explicit_start,
            )
        ],
        observed_at=1000.0,
        initial=True,
        poll_interval=1.5,
    )
    assert explicit == pytest.approx([explicit_start])


def test_prefetch_starts_near_live_edge_separately_from_worker_count():
    requested: list[str] = []
    media = (
        "#EXTM3U\n"
        "#EXT-X-TARGETDURATION:10\n"
        "#EXT-X-MEDIA-SEQUENCE:10\n"
        "#EXTINF:10.0,\n"
        "seg_10.ts\n"
        "#EXTINF:10.0,\n"
        "seg_11.ts\n"
        "#EXTINF:10.0,\n"
        "seg_12.ts\n"
    )

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            requested.append(self.path)
            if self.path == "/chunklist.m3u8":
                self._send(200, media.encode())
            elif self.path.startswith("/seg_") and self.path.endswith(".ts"):
                seg_num = int(self.path.removeprefix("/seg_").removesuffix(".ts"))
                self._send(200, f"{seg_num}:3".encode())
            else:
                self._send(404, b"not found")

        def _send(self, code: int, body: bytes) -> None:
            self.send_response(code)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/chunklist.m3u8"
    fake_cv2 = SimpleNamespace(VideoCapture=_FakeSegmentCap)

    cap = HlsPrefetchCapture(
        fake_cv2,
        url,
        None,
        workers=3,
        start_segments=1,
        open_timeout=5.0,
        segment_timeout=5.0,
    )
    try:
        assert cap.start() is True
        filmed_times = []
        frames = []
        for _ in range(3):
            assert cap.grab() is True
            ok, frame = cap.retrieve()
            assert ok is True
            frames.append(frame)
            filmed = cap.frame_filmed_at()
            assert filmed is not None
            filmed_times.append(filmed)

        # Only the newest segment (seg_12) was fetched even though workers=3.
        assert frames == [(12, 0), (12, 1), (12, 2)]
        assert "/seg_10.ts" not in requested
        assert "/seg_11.ts" not in requested
        assert "/seg_12.ts" in requested
        # Estimated filming timestamps advance by 40 ms per 25 FPS frame.
        # Allow microsecond-level rounding from float epoch -> datetime conversion.
        assert (filmed_times[1] - filmed_times[0]).total_seconds() == pytest.approx(
            0.04, abs=1e-5
        )
        assert (filmed_times[2] - filmed_times[1]).total_seconds() == pytest.approx(
            0.04, abs=1e-5
        )
    finally:
        cap.release()
        server.shutdown()
        server.server_close()
