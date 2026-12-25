"""The stream must be played at real-time speed, however slow inference is."""

import itertools
from datetime import UTC, datetime, timedelta

import pytest

from app.tracking.client.capture import read_live


class _Stream:
    """A 25 fps stream on a fake clock; ``stalls`` maps a frame to seconds blocked."""

    def __init__(self, stalls=None, restart_at=None):
        self.time = 100.0
        self.frame = -1
        self.stalls = stalls or {}
        self.restart_at = restart_at

    def grab(self):
        self.frame += 1
        self.time += self.stalls.get(self.frame, 0.0)
        if self.frame == self.restart_at:
            self.frame, self.restart_at = 0, None
        return True

    def get(self, _prop):
        return self.frame * 40.0

    def retrieve(self):
        return True, self.frame

    def now(self):
        return self.time

    def today(self):
        return datetime(2026, 1, 1, tzinfo=UTC) + timedelta(seconds=self.time)

    def sleep(self, seconds):
        self.time += seconds


def _play(stream, *, seconds, interval=0.2, inference=0.0):
    clock, frames, start = None, [], stream.time
    while stream.time - start < seconds:
        frame, clock = read_live(
            stream,
            clock,
            interval,
            now=stream.now,
            sleep=stream.sleep,
            today=stream.today,
        )
        frames.append(frame)
        stream.time += inference
    return frames


def test_frames_are_evenly_spaced_in_real_time():
    frames = _play(_Stream(), seconds=10)

    assert {b - a for a, b in itertools.pairwise(frames)} == {5}
    assert frames[-1] / 25 == pytest.approx(10, abs=0.3)


def test_slow_inference_skips_frames_instead_of_falling_behind():
    frames = _play(_Stream(), seconds=10, inference=0.5)

    assert frames[-1] / 25 == pytest.approx(10, abs=0.6)


def test_a_stall_is_not_followed_by_a_burst_of_skipping():
    frames = _play(_Stream(stalls={50: 8.0}), seconds=15)

    assert max(b - a for a, b in itertools.pairwise(frames)) == 5


def test_restarted_timestamps_resync():
    frames = _play(_Stream(restart_at=60), seconds=5)

    assert frames[-1] / 25 == pytest.approx(5 - 60 / 25, abs=0.4)


def test_end_of_stream_drops_the_clock():
    stream = _Stream()
    stream.grab = lambda: False

    assert read_live(stream, None, 0.2) == (None, None)


def test_capture_time_ignores_stalls_but_shows_skipped_video():
    stream = _Stream(stalls={6: 8.0, 11: 10.0})
    options = {"now": stream.now, "sleep": stream.sleep, "today": stream.today}
    _, first = read_live(stream, None, 0.2, **options)
    _, second = read_live(stream, first, 0.2, **options)
    _, third = read_live(stream, second, 0.2, **options)
    stream.frame += 250  # the server dropped a 10 s segment
    _, fourth = read_live(stream, third, 0.2, **options)

    assert third.captured_at - second.captured_at == timedelta(seconds=0.2)
    assert fourth.captured_at - third.captured_at > timedelta(seconds=5)


def test_6_25_fps_hits_exact_every_fourth_frame_of_25_fps_video():
    frames_at_6_0 = _play(_Stream(), seconds=10, interval=1 / 6.0)
    frames_at_6_25 = _play(_Stream(), seconds=10, interval=1 / 6.25)

    assert {b - a for a, b in itertools.pairwise(frames_at_6_0)} == {5}
    assert {b - a for a, b in itertools.pairwise(frames_at_6_25)} == {4}
    assert len(frames_at_6_25) / 10 == pytest.approx(6.25, abs=0.2)


def test_read_live_preserves_capture_filmed_at_timestamp():
    filmed = datetime(2026, 12, 25, 6, 39, 32, tzinfo=UTC)
    stream = _Stream()
    stream.frame_filmed_at = lambda: filmed

    _, clock = read_live(
        stream,
        None,
        1 / 6.25,
        now=stream.now,
        sleep=stream.sleep,
        today=stream.today,
    )

    assert clock is not None
    assert clock.filmed_at == filmed
