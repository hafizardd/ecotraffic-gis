"""Proposal Tier-2 segment emission calculation in grams per hour."""

import math
from collections.abc import Mapping
from functools import reduce
from operator import add

from app.emissions.domain.tier2_factors import (
    EMISSION_FACTORS,
    POLLUTANTS,
    VEHICLE_CATEGORIES,
    validate_emission_factors,
)


def calculate_tier2_emissions(
    vkt_km_h: Mapping[str, int | float],
    *,
    control_efficiency: float = 0.0,
    emission_factors: Mapping[str, Mapping[str, float]] = EMISSION_FACTORS,
) -> dict:
    validate_emission_factors(emission_factors)
    control_efficiency = float(control_efficiency)
    if not math.isfinite(control_efficiency) or not 0 <= control_efficiency <= 100:
        raise ValueError("control_efficiency must be between 0 and 100 percent")
    correction = (100.0 - control_efficiency) / 100.0
    vkt = {
        category: float(vkt_km_h.get(category, 0)) for category in VEHICLE_CATEGORIES
    }
    for category, value in vkt.items():
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"VKT for {category} must be finite and non-negative")
    by_category = {
        category: {
            pollutant: vkt[category]
            * emission_factors[category][pollutant]
            * correction
            for pollutant in POLLUTANTS
        }
        for category in VEHICLE_CATEGORIES
    }
    return {
        # Not sum(): its compensated rounding would change stored facts in the last digit.
        "totals_g_h": {
            pollutant: reduce(
                add,
                (by_category[category][pollutant] for category in VEHICLE_CATEGORIES),
                0.0,
            )
            for pollutant in POLLUTANTS
        },
        "by_category_g_h": by_category,
        "control_efficiency": control_efficiency,
        "correction": correction,
    }
