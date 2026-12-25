"""Regression coverage for the actual MJPEG response generator."""

import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.cameras import handler, service


class TrackedStreamTests(unittest.IsolatedAsyncioTestCase):
    async def test_frame_and_metadata_are_read_together(self):
        calls = []

        class Redis:
            async def mget(self, keys):
                calls.append(keys)
                return [b"jpeg-content", b"1000.25", None]

        class DB:
            async def execute(self, *args):
                return SimpleNamespace(
                    scalar_one_or_none=lambda: SimpleNamespace(is_active=True)
                )

        with patch.object(service.time, "time", return_value=1002.25):
            response = await handler.get_tracked_stream("test-camera", DB(), Redis())
            try:
                frame = await asyncio.wait_for(anext(response.body_iterator), 1)
            finally:
                await response.body_iterator.aclose()
        self.assertEqual(
            calls,
            [
                [
                    "tracks:snapshot:test-camera",
                    "tracks:snapshot:test-camera:published_at",
                    "tracks:snapshot:test-camera:captured_at",
                ]
            ],
        )
        header, payload = frame.split(b"\r\n\r\n", 1)
        self.assertIn(b"X-Frame-Id: 1000.25", header)
        self.assertIn(b"X-Frame-Age-Ms: 2000", header)
        self.assertIn(b"Content-Length: 12", header)
        self.assertEqual(payload, b"jpeg-content\r\n")

    async def test_frame_age_uses_filming_time_when_captured_at_is_present(self):
        class Redis:
            async def mget(self, keys):
                return [b"jpeg-content", b"1000.25", b"975.25"]

        class DB:
            async def execute(self, *args):
                return SimpleNamespace(
                    scalar_one_or_none=lambda: SimpleNamespace(is_active=True)
                )

        with patch.object(service.time, "time", return_value=1002.25):
            response = await handler.get_tracked_stream(
                "test-camera-age", DB(), Redis()
            )
            try:
                frame = await asyncio.wait_for(anext(response.body_iterator), 1)
            finally:
                await response.body_iterator.aclose()
        header, _ = frame.split(b"\r\n\r\n", 1)
        self.assertIn(b"X-Frame-Id: 1000.25", header)
        self.assertIn(b"X-Frame-Age-Ms: 27000", header)

    async def test_mjpeg_poller_does_not_skip_6_25_fps_frames(self):
        from app.live.repository.memory import InMemoryLiveHub

        hub = InMemoryLiveHub()

        class DB:
            async def execute(self, *args):
                return SimpleNamespace(
                    scalar_one_or_none=lambda: SimpleNamespace(is_active=True)
                )

        async def publish_frames():
            for idx in range(1, 6):
                hub.set_snapshot(
                    "test-camera-fps",
                    f"frame-{idx}".encode(),
                    1000.0 + idx * 0.16,
                    captured_at=980.0 + idx * 0.16,
                )
                await asyncio.sleep(0.16)

        response = await handler.get_tracked_stream("test-camera-fps", DB(), hub)
        publisher = asyncio.create_task(publish_frames())
        received_ids: list[bytes] = []
        try:
            for _ in range(5):
                part = await asyncio.wait_for(anext(response.body_iterator), 2)
                header, _ = part.split(b"\r\n\r\n", 1)
                for line in header.split(b"\r\n"):
                    if line.startswith(b"X-Frame-Id: "):
                        received_ids.append(line.split(b": ", 1)[1])
        finally:
            await publisher
            await response.body_iterator.aclose()

        self.assertEqual(len(received_ids), 5)
        self.assertEqual(len(set(received_ids)), 5)


if __name__ == "__main__":
    unittest.main()
