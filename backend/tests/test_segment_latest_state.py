from app.live.repository.segment_state import (
    load_segment_state,
    load_segment_states,
    save_segment_state,
)


class FakeRedis:
    def __init__(self):
        self.values = {}

    def setex(self, key, ttl, value):
        self.values[key] = value

    def get(self, key):
        return self.values.get(key)

    def scan_iter(self, match):
        return iter(self.values)


def test_segment_latest_state_round_trip_and_listing():
    redis = FakeRedis()
    stored = save_segment_state(
        redis, "SEG-0001", {"total_emission_g_h": 49.05}, ttl_seconds=60
    )
    assert stored["segment_id"] == "SEG-0001"
    assert load_segment_state(redis, "SEG-0001")["total_emission_g_h"] == 49.05
    assert load_segment_states(redis) == {"SEG-0001": stored}
