"""Redis-backed current emission state for low-latency reads."""

import json
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from app.emissions.domain.camera_aggregation import (
    AggregatedEmission,
)
from app.live.domain import (
    FreshnessPolicy,
    add_freshness,
    camera_state,
    parse_observed_at,
)


def camera_key(camera_id: str) -> str:
    return f"emission:camera:{camera_id}"


def save_camera_state(
    redis: Any, emission: AggregatedEmission, *, ttl_seconds: int, now: datetime
) -> dict[str, Any]:
    """Store the latest aggregated emission state for one camera."""
    payload = camera_state(emission, now)
    redis.setex(
        camera_key(emission.camera_id),
        ttl_seconds,
        json.dumps(payload, separators=(",", ":")),
    )
    return payload


def load_camera_state(redis: Any, camera_id: str) -> dict[str, Any] | None:
    return decode_camera_state(redis.get(camera_key(camera_id)))


async def load_camera_states(
    redis: Any,
    camera_ids: list[str],
    *,
    now: datetime,
    freshness_policy: FreshnessPolicy | None = None,
) -> dict[str, dict[str, Any]]:
    """Read many cameras at once without blocking the event loop; skips bad data."""
    if not camera_ids:
        return {}
    values = await redis.mget([camera_key(camera_id) for camera_id in camera_ids])
    states = {
        camera_id: _readable_state(value, now, freshness_policy)
        for camera_id, value in zip(camera_ids, values, strict=True)
    }
    return {
        camera_id: state for camera_id, state in states.items() if state is not None
    }


def decode_camera_state(value: str | bytes | None) -> dict[str, Any] | None:
    if value is None:
        return None
    decoded = json.loads(value.decode("utf-8") if isinstance(value, bytes) else value)
    if not isinstance(decoded, Mapping):
        raise ValueError("latest emission state must be a JSON object")  # noqa: TRY004 - callers catch ValueError
    return dict(decoded)


def _readable_state(
    value: str | bytes | None, now: datetime, policy: FreshnessPolicy | None
) -> dict[str, Any] | None:
    try:
        state = decode_camera_state(value)
        if state is None or policy is None:
            return state
        return add_freshness(
            state,
            observed_at=parse_observed_at(
                state.get("captured_at") or state.get("timestamp")
            ),
            now=now,
            policy=policy,
        )
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None
