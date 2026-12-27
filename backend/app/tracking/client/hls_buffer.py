"""Parallel HLS segment prefetcher with a VideoCapture-compatible interface.

From the Hugging Face Space, one connection to the upstream Jogja CCTV server gets
~2.4 Mbps, slower than the ~4.1 Mbps stream, but several at once each keep that
speed. Segments are therefore downloaded in parallel, so frames arrive without
stalls, and each segment is fetched in several byte ranges at once, because a 10 s
segment on one connection takes ~20 s and all of that is added to the live delay.
"""

from __future__ import annotations

import logging
import os
import queue
import re
import shutil
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import CancelledError, Future, ThreadPoolExecutor
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import urljoin, urlparse

import httpx
import m3u8

logger = logging.getLogger(__name__)

_CAP_PROP_POS_MSEC = 0
_CAP_PROP_FPS = 5
# First byte range of a segment. A 10 s segment is ~5 MB, so with 4 connections
# the remaining ranges come out about the same size.
_FIRST_RANGE_BYTES = 1_280_000
_CONTENT_RANGE = re.compile(r"bytes (\d+)-(\d+)/(\d+)")


@dataclass(frozen=True, slots=True)
class HlsSegment:
    seq: int
    duration: float
    url: str
    program_date_time: float | None = None


@dataclass(frozen=True, slots=True)
class MediaPlaylist:
    target_duration: float
    segments: list[HlsSegment]


@dataclass(frozen=True, slots=True)
class DownloadedSegment:
    """One prefetched upstream HLS segment ready for chunk-level processing."""

    segment: HlsSegment
    path: Path
    filmed_start: float
    gap_segments: int = 0
    # From first seeing the segment in the playlist to having it on disk and in turn.
    fetch_seconds: float = 0.0


def is_hls_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and parsed.path.lower().endswith(".m3u8")


def parse_master_playlist(text: str, base_url: str) -> str | None:
    """Return the first child media playlist URL if ``text`` is a master playlist."""
    playlist = m3u8.loads(text, uri=base_url)
    if playlist.is_variant and playlist.playlists:
        uri = playlist.playlists[0].uri
        return urljoin(base_url, uri) if uri else None
    return None


def _segment_program_date_time(seg: Any) -> float | None:
    pdt = getattr(seg, "program_date_time", None)
    if not isinstance(pdt, datetime):
        return None
    if pdt.tzinfo is None or pdt.utcoffset() is None:
        pdt = pdt.replace(tzinfo=UTC)
    return pdt.timestamp()


def parse_media_playlist(text: str, base_url: str) -> MediaPlaylist:
    """Parse an HLS media playlist into ordered segments with sequence numbers."""
    playlist = m3u8.loads(text, uri=base_url)
    media_seq = int(playlist.media_sequence or 0)
    target_duration = max(1.0, float(playlist.target_duration or 10.0))
    segments = [
        HlsSegment(
            seq=media_seq + index,
            duration=max(
                0.1,
                float(seg.duration) if seg.duration is not None else target_duration,
            ),
            url=urljoin(base_url, seg.uri or ""),
            program_date_time=_segment_program_date_time(seg),
        )
        for index, seg in enumerate(playlist.segments)
        if seg.uri
    ]
    return MediaPlaylist(target_duration=target_duration, segments=segments)


def _poll_interval(target_duration: float) -> float:
    return max(0.75, min(1.0, target_duration / 8.0))


def _estimate_segment_starts(
    segments: list[HlsSegment],
    *,
    observed_at: float,
    initial: bool,
    poll_interval: float,
) -> list[float]:
    """Estimate when each segment started filming (Unix epoch seconds).

    Uses ``#EXT-X-PROGRAM-DATE-TIME`` when the playlist provides it; otherwise
    anchors the newest segment's end time to when it was first seen (midpoint of
    the segment duration on connect, or midpoint of the poll interval afterwards)
    and walks backwards by each segment's duration.
    """
    if not segments:
        return []
    cursor_end = (
        observed_at - 0.5 * segments[-1].duration
        if initial
        else observed_at - 0.5 * poll_interval
    )
    starts = [0.0] * len(segments)
    for index in range(len(segments) - 1, -1, -1):
        segment = segments[index]
        if segment.program_date_time is not None:
            start = segment.program_date_time
        else:
            start = cursor_end - segment.duration
        starts[index] = start
        cursor_end = start
    return starts


def _parse_content_range(resp: httpx.Response) -> tuple[int, int, int]:
    """Return ``(start, end, total)`` of a 206 response, ``end`` inclusive."""
    match = _CONTENT_RANGE.fullmatch(resp.headers.get("Content-Range", "").strip())
    if resp.status_code != 206 or match is None:
        raise ValueError("upstream did not return the requested byte range")
    return int(match[1]), int(match[2]), int(match[3])


def _split_range(start: int, total: int, count: int) -> list[tuple[int, int]]:
    """Split ``[start, total)`` into up to ``count`` inclusive byte ranges."""
    if start >= total or count < 1:
        return []
    size = -(-(total - start) // count)
    return [(at, min(at + size, total) - 1) for at in range(start, total, size)]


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
        segment_connections: int = 1,
        start_segments: int = 1,
        open_timeout: float = 10.0,
        segment_timeout: float = 30.0,
    ) -> None:
        self._cv2 = cv2_module
        self._stream_url = stream_url
        self._referer = referer
        self._workers = max(1, int(workers))
        self._segment_connections = max(1, int(segment_connections))
        self._start_segments = max(1, int(start_segments))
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
                max_connections=self._workers + self._segment_connections + 1,
                max_keepalive_connections=self._workers + self._segment_connections + 1,
            ),
        )
        self._tmpdir = Path(tempfile.mkdtemp(prefix="ecotraffic-hls-"))
        self._stop = threading.Event()
        self._queue: queue.Queue[
            tuple[HlsSegment, float, float, Future[Path | None]] | None
        ] = queue.Queue(maxsize=self._workers + 2)
        self._executor = ThreadPoolExecutor(
            max_workers=self._workers, thread_name_prefix="hls-dl"
        )
        # Shared by all segments, which caps the extra connections to the upstream.
        self._range_executor = (
            ThreadPoolExecutor(
                max_workers=self._segment_connections - 1,
                thread_name_prefix="hls-range",
            )
            if self._segment_connections > 1
            else None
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
        self._seg_filmed_start: float | None = None
        self._last_filmed_at: float | None = None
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
        # Mark older playlist tail entries seen so the producer only downloads
        # segments from the chosen live-edge offset forward.
        start_slice = playlist.segments[-self._start_segments :]
        for skipped in playlist.segments[: -len(start_slice)]:
            self._remember_seen(skipped.url)
        self._enqueue_segments(
            start_slice,
            initial=True,
            poll_interval=_poll_interval(playlist.target_duration),
        )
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

    def frame_filmed_at(self) -> datetime | None:
        """Estimated UTC time when the last grabbed frame was filmed."""
        if self._last_filmed_at is None:
            return None
        return datetime.fromtimestamp(self._last_filmed_at, tz=UTC)

    def next_segment(self) -> DownloadedSegment | None:
        """Return the next prefetched segment file on disk for chunk processing.

        Caller owns deleting ``DownloadedSegment.path`` once finished. Returns
        ``None`` when the stream ends, times out, or hits repeated segment errors.
        """
        if not self.isOpened():
            return None
        skipped_segments = 0
        while not self._stop.is_set():
            deadline = time.monotonic() + self._segment_timeout
            remaining = max(0.1, deadline - time.monotonic())
            try:
                item = self._queue.get(timeout=remaining)
            except queue.Empty:
                return None
            if item is None:
                return None
            segment, start_epoch, seen_mono, future = item
            remaining = max(0.1, deadline - time.monotonic())
            try:
                path = future.result(timeout=remaining)
            except Exception:
                path = None
            if path is None or self._stop.is_set():
                if self._stop.is_set():
                    return None
                skipped_segments += 1
                if skipped_segments >= 2:
                    return None
                continue
            gap_segments = 0
            if self._prev_segment is not None:
                delta_seq = segment.seq - self._prev_segment.seq
                # Sequence jump > 1 means missed segments; rollback means restart.
                gap_segments = max(0, delta_seq - 1) if delta_seq >= 1 else 1
            self._prev_segment = segment
            return DownloadedSegment(
                segment=segment,
                path=path,
                filmed_start=start_epoch,
                gap_segments=gap_segments,
                fetch_seconds=time.monotonic() - seen_mono,
            )
        return None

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
        if self._range_executor is not None:
            self._range_executor.shutdown(wait=True, cancel_futures=True)
        self._executor.shutdown(wait=True, cancel_futures=True)
        shutil.rmtree(self._tmpdir, ignore_errors=True)

    def _producer_loop(self, target_duration: float) -> None:
        poll_interval = _poll_interval(target_duration)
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
            poll_interval = _poll_interval(playlist.target_duration)
            self._enqueue_segments(
                playlist.segments, initial=False, poll_interval=poll_interval
            )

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

    def _remember_seen(self, url: str) -> None:
        if url in self._seen_set:
            return
        if len(self._seen) == self._seen.maxlen:
            evicted = self._seen.popleft()
            self._seen_set.discard(evicted)
        self._seen.append(url)
        self._seen_set.add(url)

    def _enqueue_segments(
        self,
        segments: list[HlsSegment],
        *,
        initial: bool = False,
        poll_interval: float = 0.0,
    ) -> None:
        unseen = [seg for seg in segments if seg.url not in self._seen_set]
        if not unseen:
            return
        starts = _estimate_segment_starts(
            unseen,
            observed_at=time.time(),
            initial=initial,
            poll_interval=poll_interval,
        )
        seen_mono = time.monotonic()
        for segment, start_epoch in zip(unseen, starts):
            if self._stop.is_set():
                return
            self._remember_seen(segment.url)

            self._file_seq += 1
            dest = self._tmpdir / f"seg_{self._file_seq:06d}.ts"
            future = self._executor.submit(self._download_segment, segment.url, dest)
            while not self._stop.is_set():
                try:
                    self._queue.put(
                        (segment, start_epoch, seen_mono, future), timeout=0.5
                    )
                    break
                except queue.Full:
                    continue

    def _download_segment(self, url: str, dest: Path) -> Path | None:
        if self._stop.is_set():
            return None
        try:
            self._fetch_segment(url, dest)
            return dest
        except Exception:
            try:
                dest.unlink(missing_ok=True)
            except OSError:
                pass
            return None

    def _fetch_segment(self, url: str, dest: Path) -> None:
        """Download ``url`` to ``dest``, over several connections when possible."""
        ranges = self._range_executor
        headers = (
            {} if ranges is None else {"Range": f"bytes=0-{_FIRST_RANGE_BYTES - 1}"}
        )
        rest: list[Future[None]] = []
        try:
            with self._http.stream(
                "GET", url, headers=headers, timeout=self._segment_timeout
            ) as resp:
                resp.raise_for_status()
                with dest.open("wb") as handle:
                    if ranges is None or resp.status_code == 200:
                        # The upstream sent the whole segment.
                        self._write_body(resp, handle)
                        return
                    start, end, total = _parse_content_range(resp)
                    if start != 0:
                        raise ValueError("upstream returned a different byte range")
                    handle.truncate(total)
                    # The size is known as soon as the headers arrive, so the other
                    # ranges download while this one does.
                    rest = [
                        ranges.submit(self._fetch_range, url, dest, first, last)
                        for first, last in _split_range(
                            end + 1, total, self._segment_connections - 1
                        )
                    ]
                    self._write_body(resp, handle, expected=end + 1)
            for future in rest:
                future.result()
        finally:
            # Nothing may still be writing when the caller deletes the file. Not
            # concurrent.futures.wait(), which hangs on futures cancelled by release().
            for future in rest:
                with suppress(CancelledError):
                    future.exception()

    def _fetch_range(self, url: str, dest: Path, first: int, last: int) -> None:
        """Download one byte range into its place in ``dest``, retrying once."""
        for attempt in range(2):
            try:
                with self._http.stream(
                    "GET",
                    url,
                    headers={"Range": f"bytes={first}-{last}"},
                    timeout=self._segment_timeout,
                ) as resp:
                    resp.raise_for_status()
                    if _parse_content_range(resp)[:2] != (first, last):
                        raise ValueError("upstream returned a different byte range")
                    with dest.open("r+b") as handle:
                        handle.seek(first)
                        self._write_body(resp, handle, expected=last - first + 1)
                return
            except Exception:
                if attempt or self._stop.is_set():
                    raise

    def _write_body(
        self, resp: httpx.Response, handle: BinaryIO, *, expected: int | None = None
    ) -> None:
        written = 0
        for chunk in resp.iter_bytes(64 * 1024):
            if self._stop.is_set():
                raise RuntimeError("capture released")
            written += handle.write(chunk)
        if expected is not None and written != expected:
            raise ValueError(f"expected {expected} bytes, got {written}")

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
        segment, start_epoch, _, future = item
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
        self._seg_filmed_start = start_epoch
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
        if self._seg_filmed_start is not None:
            self._last_filmed_at = self._seg_filmed_start + (local_ms / 1000.0)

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
