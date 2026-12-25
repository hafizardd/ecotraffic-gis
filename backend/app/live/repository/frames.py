"""Short-lived compressed frame storage outside the Celery message body."""

from typing import Any


class FrameEncodingError(RuntimeError):
    pass


class FramePayloadTooLarge(FrameEncodingError):
    pass


class FrameUnavailable(RuntimeError):
    pass


def encode_frame(
    frame: Any, *, max_bytes: int, jpeg_quality: int, cv2_module: Any | None = None
) -> bytes:
    cv2 = cv2_module or _cv2()
    ok, encoded = cv2.imencode(
        ".jpg",
        frame,
        [cv2.IMWRITE_JPEG_QUALITY, jpeg_quality],
    )
    if not ok:
        raise FrameEncodingError("OpenCV could not encode the sampled frame")

    payload = encoded.tobytes()
    size_bytes = len(payload)
    if size_bytes > max_bytes:
        raise FramePayloadTooLarge(
            f"Encoded frame is {size_bytes} bytes; limit is {max_bytes} bytes"
        )
    return payload


def store_frame(
    redis: Any,
    key: str,
    frame: Any,
    *,
    ttl_seconds: int,
    max_bytes: int,
    jpeg_quality: int,
    published_at: float | None = None,
    captured_at: float | None = None,
    cv2_module: Any | None = None,
) -> None:
    payload = encode_frame(
        frame, max_bytes=max_bytes, jpeg_quality=jpeg_quality, cv2_module=cv2_module
    )
    if published_at is None:
        redis.setex(key, ttl_seconds, payload)
        return
    # Publish JPEG and its timestamps atomically; readers use MGET.
    with redis.pipeline(transaction=True) as pipe:
        pipe.setex(key, ttl_seconds, payload)
        pipe.setex(f"{key}:published_at", ttl_seconds, str(published_at))
        if captured_at is not None:
            pipe.setex(f"{key}:captured_at", ttl_seconds, str(captured_at))
        pipe.execute()


def load_frame(
    redis: Any,
    key: str,
    *,
    cv2_module: Any | None = None,
    numpy_module: Any | None = None,
) -> Any:
    payload = redis.get(key)
    if payload is None:
        raise FrameUnavailable("Inference frame expired or is unavailable")

    cv2 = cv2_module or _cv2()
    np = numpy_module or _numpy()
    encoded = np.frombuffer(payload, dtype=np.uint8)
    frame = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if frame is None or getattr(frame, "size", 0) == 0:
        raise FrameEncodingError("Stored inference frame could not be decoded")
    return frame


# Imported on use: the API image has no OpenCV.
def _cv2() -> Any:
    import cv2

    return cv2


def _numpy() -> Any:
    import numpy as np

    return np
