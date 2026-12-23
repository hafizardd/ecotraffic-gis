"""Redis-backed current emission state for low-latency reads."""

import json
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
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


class LatestEmissionStateStore:
    """Store the latest aggregated emission state for each camera."""

    def __init__(
        self,
        redis_client: Any,
        *,
        ttl_seconds: int,
        freshness_policy: FreshnessPolicy | None = None,
    ) -> None:
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be greater than zero")
        self.redis = redis_client
        self.ttl_seconds = ttl_seconds
        self.freshness_policy = freshness_policy

    def save(self, emission: AggregatedEmission) -> dict[str, Any]:
        payload = self.payload_for(emission)
        self.redis.setex(
            self.key_for(emission.camera_id),
            self.ttl_seconds,
            json.dumps(payload, separators=(",", ":")),
        )
        return payload

    def get(self, camera_id: str) -> dict[str, Any] | None:
        return self.decode(self.redis.get(self.key_for(camera_id)))

    @staticmethod
    def key_for(camera_id: str) -> str:
        return f"emission:camera:{camera_id}"

    def payload_for(self, emission: AggregatedEmission) -> dict[str, Any]:
        payload = camera_state(emission, datetime.now(UTC))
        if self.freshness_policy is None:
            return payload
        return add_freshness(
            payload,
            observed_at=emission.last_captured_at,
            now=datetime.now(UTC),
            policy=self.freshness_policy,
        )

    @staticmethod
    def decode(value: str | bytes | None) -> dict[str, Any] | None:
        if value is None:
            return None
        if isinstance(value, bytes):
            value = value.decode("utf-8")
        decoded = json.loads(value)
        if not isinstance(decoded, Mapping):
            raise ValueError("latest emission state must be a JSON object")  # noqa: TRY004 - callers catch ValueError
        return dict(decoded)


class AsyncLatestEmissionStateStore:
    """Async counterpart used by request handlers without blocking the event loop."""

    def __init__(
        self,
        redis_client: Any,
        *,
        freshness_policy: FreshnessPolicy | None = None,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self.redis = redis_client
        self.freshness_policy = freshness_policy
        self.now = now or (lambda: datetime.now(UTC))

    async def get_many(self, camera_ids: list[str]) -> dict[str, dict[str, Any]]:
        if not camera_ids:
            return {}
        values = await self.redis.mget(
            [LatestEmissionStateStore.key_for(camera_id) for camera_id in camera_ids]
        )
        states = {}
        for camera_id, value in zip(camera_ids, values, strict=True):
            try:
                state = LatestEmissionStateStore.decode(value)
                if state is not None and self.freshness_policy is not None:
                    state = add_freshness(
                        state,
                        observed_at=parse_observed_at(
                            state.get("captured_at") or state.get("timestamp")
                        ),
                        now=self.now(),
                        policy=self.freshness_policy,
                    )
            except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
                continue
            if state is not None:
                states[camera_id] = state
        return states
