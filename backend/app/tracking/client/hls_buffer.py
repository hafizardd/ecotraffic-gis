"""Parallel HLS segment prefetcher with a VideoCapture-compatible interface.

The upstream Jogja CCTV server throttles each TCP connection to ~2.3 Mbps,
which is slower than the ~3.4 Mbps 1080p stream bitrate and causes 3-5 s stalls
when FFmpeg downloads segments sequentially. Downloading 3 segments in parallel
yields ~6 Mbps aggregate throughput so frames arrive without stalls.
"""

from __future__ import annotations

import logging
import os
import queue
import shutil
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

logger = logging.getLogger(__name__)

_CAP_PROP_POS_MSEC = 0
_CAP_PROP_FPS = 5


@dataclass(frozen=True, slots=True)
class HlsSegment:
    seq: int
    duration: float
    url: str


@dataclass(frozen=True, slots=True)
class MediaPlaylist:
    target_duration: float
    segments: list[HlsSegment]


def is_hls_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and parsed.path.lower().endswith(".m3u8")


def parse_master_playlist(text: str, base_url: str) -> str | None:
    """Return the first child media playlist URL if ``text`` is a master playlist."""
    expect_variant = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-STREAM-INF"):
            expect_variant = True
            continue
        if line.startswith("#"):
            continue
        if expect_variant or ".m3u8" in line.lower():
            return urljoin(base_url, line)
    return None


def parse_media_playlist(text: str, base_url: str) -> MediaPlaylist:
    """Parse an HLS media playlist into ordered segments with sequence numbers."""
    media_seq = 0
    target_duration = 10.0
    next_duration: float | None = None
    segments: list[HlsSegment] = []

    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                media_seq = int(line.split(":", 1)[1].strip())
            except ValueError:
                pass
            continue
        if line.startswith("#EXT-X-TARGETDURATION:"):
            try:
                target_duration = max(1.0, float(line.split(":", 1)[1].strip()))
            except ValueError:
                pass
            continue
        if line.startswith("#EXTINF:"):
            value = line.split(":", 1)[1].split(",", 1)[0].strip()
            try:
                next_duration = max(0.1, float(value))
            except ValueError:
                next_duration = target_duration
            continue
        if line.startswith("#"):
            continue
        duration = next_duration if next_duration is not None else target_duration
        segments.append(
            HlsSegment(
                seq=media_seq + len(segments),
                duration=duration,
                url=urljoin(base_url, line),
            )
        )
        next_duration = None

    return MediaPlaylist(target_duration=target_duration, segments=segments)


class HlsPrefetchCapture:
    """Downloads HLS segments in parallel and decodes them sequentially via OpenCV.

    Exposes the subset of ``cv2.VideoCapture`` used by ``read_live`` and the
    tracking worker: ``isOpened``, ``grab``, ``get``, ``retrieve``, ``release``.
    """

    def __init__(
        self,
        cv2_module: Any,
        stream_url: str,
        referer: str | None,
        *,
        workers: int = 3,
        open_timeout: float = 10.0,
        segment_timeout: float = 30.0,
    ) -> None:
        self._cv2 = cv2_module
        self._stream_url = stream_url
        self._referer = referer
        self._workers = max(1, int(workers))
        self._open_timeout = float(open_timeout)
        self._segment_timeout = float(segment_timeout)

        headers = {"User-Agent": "EcoTrafficGIS/1.0"}
        if referer:
            headers["Referer"] = referer
        self._http = httpx.Client(
            headers=headers,
            follow_redirects=True,
            timeout=httpx.Timeout(self._segment_timeout, connect=self._open_timeout),
            limits=httpx.Limits(
                max_connections=self._workers + 2,
                max_keepalive_connections=self._workers + 2,
            ),
        )
        self._tmpdir = Path(tempfile.mkdtemp(prefix="ecotraffic-hls-"))
        self._stop = threading.Event()
        self._queue: queue.Queue[tuple[HlsSegment, Future[Path | None]] | None] = (
            queue.Queue(maxsize=self._workers + 2)
        )
        self._executor = ThreadPoolExecutor(
            max_workers=self._workers, thread_name_prefix="hls-dl"
        )
        self._media_url: str | None = None
        self._seen: deque[str] = deque(maxlen=64)
        self._seen_set: set[str] = set()
        self._file_seq = 0
        self._producer: threading.Thread | None = None

        self._cap: Any | None = None
        self._current_path: Path | None = None
        self._prev_segment: HlsSegment | None = None
        self._seg_start_ms = 0.0
        self._seg_first_raw_ms: float | None = None
        self._seg_frame_index = 0
        self._frame_step_ms = 40.0
        self._last_local_ms = 0.0
        self._last_pos_ms = 0.0
        self._opened = False

    def start(self) -> bool:
        """Validate the playlist and begin background segment prefetching."""
        try:
            playlist = self._fetch_media_playlist()
        except Exception:
            logger.warning(
                "hls_prefetch_open_failed",
                extra={"stream_url": self._stream_url},
                exc_info=True,
            )
            self.release()
            return False
        if not playlist.segments:
            self.release()
            return False

        self._opened = True
        # Start near the live edge and never block start() on a long playlist.
        self._enqueue_segments(playlist.segments[-self._workers :])
        self._producer = threading.Thread(
            target=self._producer_loop,
            args=(playlist.target_duration,),
            name="hls-prefetch-poll",
            daemon=True,
        )
        self._producer.start()
        return True

    def isOpened(self) -> bool:
        return self._opened and not self._stop.is_set()

    def grab(self) -> bool:
        if not self.isOpened():
            return False
        skipped_segments = 0
        while not self._stop.is_set():
            if self._cap is not None:
                if self._cap.grab():
                    self._update_position()
                    return True
                self._close_current_segment()
            opened, retryable = self._open_next_segment()
            if opened:
                skipped_segments = 0
                continue
            if not retryable:
                return False
            skipped_segments += 1
            if skipped_segments >= 2:
                return False
        return False

    def get(self, prop_id: int) -> float:
        if prop_id == _CAP_PROP_POS_MSEC:
            return self._last_pos_ms
        if self._cap is not None:
            return float(self._cap.get(prop_id))
        return 0.0

    def retrieve(self) -> tuple[bool, Any | None]:
        if self._cap is None:
            return False, None
        return self._cap.retrieve()

    def release(self) -> None:
        if self._stop.is_set():
            return
        self._stop.set()
        self._opened = False
        self._close_current_segment()
        # Unblock any waiting producer/consumer.
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            pass
        try:
            self._http.close()
        except Exception:
            pass
        # Wait for in-flight download threads to exit before removing _tmpdir.
        self._executor.shutdown(wait=True, cancel_futures=True)
        shutil.rmtree(self._tmpdir, ignore_errors=True)

    def _producer_loop(self, target_duration: float) -> None:
        poll_interval = max(1.0, min(2.5, target_duration / 4.0))
        consecutive_errors = 0
        while not self._stop.wait(poll_interval):
            try:
                playlist = self._fetch_media_playlist()
            except Exception:
                consecutive_errors += 1
                # Child playlist session may have expired; re-resolve master URL.
                self._media_url = None
                if consecutive_errors >= 5:
                    logger.warning(
                        "hls_prefetch_playlist_failed",
                        extra={"stream_url": self._stream_url},
                    )
                    try:
                        self._queue.put(None, timeout=1.0)
                    except queue.Full:
                        pass
                    return
                continue
            consecutive_errors = 0
            poll_interval = max(1.0, min(2.5, playlist.target_duration / 4.0))
            self._enqueue_segments(playlist.segments)

    def _fetch_media_playlist(self) -> MediaPlaylist:
        if self._media_url is None:
            resp = self._http.get(self._stream_url, timeout=self._open_timeout)
            resp.raise_for_status()
            base = str(resp.url)
            child = parse_master_playlist(resp.text, base)
            if child is None:
                self._media_url = base
                return parse_media_playlist(resp.text, base)
            self._media_url = child

        resp = self._http.get(self._media_url, timeout=self._open_timeout)
        resp.raise_for_status()
        return parse_media_playlist(resp.text, str(resp.url))

    def _enqueue_segments(self, segments: list[HlsSegment]) -> None:
        for segment in segments:
            if self._stop.is_set():
                return
            if segment.url in self._seen_set:
                continue
            if len(self._seen) == self._seen.maxlen:
                evicted = self._seen.popleft()
                self._seen_set.discard(evicted)
            self._seen.append(segment.url)
            self._seen_set.add(segment.url)

            self._file_seq += 1
            dest = self._tmpdir / f"seg_{self._file_seq:06d}.ts"
            future = self._executor.submit(self._download_segment, segment.url, dest)
            while not self._stop.is_set():
                try:
                    self._queue.put((segment, future), timeout=0.5)
                    break
                except queue.Full:
                    continue

    def _download_segment(self, url: str, dest: Path) -> Path | None:
        if self._stop.is_set():
            return None
        try:
            with self._http.stream("GET", url, timeout=self._segment_timeout) as resp:
                resp.raise_for_status()
                with dest.open("wb") as handle:
                    for chunk in resp.iter_bytes(64 * 1024):
                        if self._stop.is_set():
                            return None
                        handle.write(chunk)
            return dest
        except Exception:
            try:
                dest.unlink(missing_ok=True)
            except OSError:
                pass
            return None

    def _open_next_segment(self) -> tuple[bool, bool]:
        """Open the next prefetched segment. Returns ``(opened, retryable)``."""
        deadline = time.monotonic() + self._segment_timeout
        remaining = max(0.1, deadline - time.monotonic())
        try:
            item = self._queue.get(timeout=remaining)
        except queue.Empty:
            return False, False
        if item is None:
            return False, False
        segment, future = item
        remaining = max(0.1, deadline - time.monotonic())
        try:
            path = future.result(timeout=remaining)
        except Exception:
            return False, True
        if path is None or self._stop.is_set():
            return False, not self._stop.is_set()

        cap = self._cv2.VideoCapture(str(path))
        if not cap.isOpened():
            try:
                cap.release()
            except Exception:
                pass
            self._unlink(path)
            return False, True

        if self._prev_segment is not None:
            prev_dur_ms = (
                self._last_local_ms + self._frame_step_ms
                if self._seg_frame_index > 0
                else self._prev_segment.duration * 1000.0
            )
            gap_segments = max(0, segment.seq - self._prev_segment.seq - 1)
            gap_ms = gap_segments * self._prev_segment.duration * 1000.0
            self._seg_start_ms += prev_dur_ms + gap_ms

        fps = float(cap.get(_CAP_PROP_FPS) or 0.0)
        if 1.0 <= fps <= 120.0:
            self._frame_step_ms = 1000.0 / fps
        self._cap = cap
        self._current_path = path
        self._prev_segment = segment
        self._seg_first_raw_ms = None
        self._seg_frame_index = 0
        self._last_local_ms = 0.0
        return True, False

    def _update_position(self) -> None:
        assert self._cap is not None
        raw_ms = float(self._cap.get(_CAP_PROP_POS_MSEC) or 0.0)
        if self._seg_first_raw_ms is None:
            self._seg_first_raw_ms = raw_ms
            local_ms = 0.0
        elif raw_ms > self._seg_first_raw_ms:
            local_ms = raw_ms - self._seg_first_raw_ms
        else:
            local_ms = self._seg_frame_index * self._frame_step_ms
        self._seg_frame_index += 1
        self._last_local_ms = local_ms
        self._last_pos_ms = self._seg_start_ms + local_ms

    def _close_current_segment(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception:
                pass
            self._cap = None
        if self._current_path is not None:
            self._unlink(self._current_path)
            self._current_path = None

    @staticmethod
    def _unlink(path: Path) -> None:
        try:
            os.unlink(path)
        except OSError:
            pass
