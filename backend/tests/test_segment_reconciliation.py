from datetime import UTC, datetime

import pytest

from app.emissions.domain.segment_emission import calculate_segment_emission
from app.emissions.domain.segment_observation import SegmentTrafficObservation


def test_category_pollutants_reconcile_to_pollutant_totals():
    captured_at = datetime(2026, 9, 3, 10, tzinfo=UTC)
    observation = SegmentTrafficObservation(
        "camera-a",
        "segment-1",
        "northbound",
        captured_at,
        60,
        {"motorcycle": 40, "car": 10, "bus": 1, "truck": 2},
    )
    result = calculate_segment_emission(
        [observation],
        period_start=captured_at,
        period_end=captured_at.replace(minute=1),
        road_length_km=0.8,
    )
    breakdown = result["emissions"]["by_category_g_h"]
    totals = result["emissions"]["totals_g_h"]
    for pollutant, total in totals.items():
        assert sum(values[pollutant] for values in breakdown.values()) == pytest.approx(
            total
        )
