"""Redis-backed latest state for road segments."""

import json
from datetime import datetime
from typing import Any

_SAVE_IF_NEWER = """
local old = redis.call('GET', KEYS[1])
local incoming = cjson.decode(ARGV[2])
if old then
    local current = cjson.decode(old)
    local a = current._observed_epoch or 0
    local b = incoming._observed_epoch or 0
    if a > b or (a == b and (current._processed_epoch or 0) > (incoming._processed_epoch or 0)) then
        return old
    end
end
redis.call('SETEX', KEYS[1], ARGV[1], ARGV[2])
return ARGV[2]
"""


def segment_key(segment_id: str) -> str:
    return f"emission:segment:{segment_id}"


def save_segment_state_json(
    redis: Any, segment_id: str, state: dict, *, ttl_seconds: int
) -> str:
    """Keep the newest state and return the stored JSON string without re-parsing."""
    payload = {
        "segment_id": segment_id,
        **state,
        "_observed_epoch": _epoch(state.get("observed_at")),
        "_processed_epoch": _epoch(
            state.get("processed_at") or state.get("calculated_at")
        ),
    }
    serialized = json.dumps(payload, separators=(",", ":"), default=str)
    if hasattr(redis, "eval"):
        # Compare-and-set is atomic even when worker retries finish out of order.
        stored = redis.eval(
            _SAVE_IF_NEWER, 1, segment_key(segment_id), ttl_seconds, serialized
        )
        return stored.decode("utf-8") if isinstance(stored, bytes) else stored
    current = load_segment_state(redis, segment_id)
    if current and (
        current.get("_observed_epoch", 0),
        current.get("_processed_epoch", 0),
    ) > (payload["_observed_epoch"], payload["_processed_epoch"]):
        return json.dumps(current, separators=(",", ":"), default=str)
    redis.setex(segment_key(segment_id), ttl_seconds, serialized)
    return serialized


def save_segment_state(
    redis: Any, segment_id: str, state: dict, *, ttl_seconds: int
) -> dict:
    """Keep the newest state; returns what is stored afterwards."""
    return json.loads(
        save_segment_state_json(redis, segment_id, state, ttl_seconds=ttl_seconds)
    )


def load_segment_state(redis: Any, segment_id: str) -> dict | None:
    value = redis.get(segment_key(segment_id))
    if value is None:
        return None
    return json.loads(value.decode("utf-8") if isinstance(value, bytes) else value)


def load_segment_states(redis: Any) -> dict[str, dict]:
    keys = [
        key.decode("utf-8") if isinstance(key, bytes) else key
        for key in redis.scan_iter(match="emission:segment:*")
    ]
    if not keys:
        return {}
    if hasattr(redis, "mget"):
        values = redis.mget(keys)
    else:
        values = [redis.get(key) for key in keys]
    states: dict[str, dict] = {}
    for key, value in zip(keys, values, strict=False):
        if value is None:
            continue
        segment_id = key.removeprefix("emission:segment:")
        states[segment_id] = json.loads(
            value.decode("utf-8") if isinstance(value, bytes) else value
        )
    return states


def _epoch(value: str | None) -> float:
    return datetime.fromisoformat(value).timestamp() if value else 0
