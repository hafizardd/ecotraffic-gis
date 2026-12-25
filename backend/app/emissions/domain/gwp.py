"""IPCC AR6 GWP100 factors and derived CO2-equivalent calculation."""

import math

GWP_STANDARD = "ipcc_ar6_gwp100"

# IPCC AR6 GWP100 (100-year time horizon): CO2 = 1.0, CH4 = 27.0, N2O = 273.0.
GWP_100: dict[str, float] = {
    "CO2": 1.0,
    "CH4": 27.0,
    "N2O": 273.0,
}

# Derived greenhouse-gas equivalent metrics; never summed into physical mass totals.
DERIVED_EMISSIONS = ("CO2eq",)


def calculate_co2eq(
    co2: float | None,
    ch4: float | None,
    n2o: float | None,
) -> float | None:
    """Compute CO2eq = CO2 + 27 * CH4 + 273 * N2O in the input mass-rate unit.

    Returns ``None`` when any input is missing or non-finite so absent legacy
    values are never coerced to zero.
    """
    if co2 is None or ch4 is None or n2o is None:
        return None
    co2_f, ch4_f, n2o_f = float(co2), float(ch4), float(n2o)
    if not (math.isfinite(co2_f) and math.isfinite(ch4_f) and math.isfinite(n2o_f)):
        return None
    return GWP_100["CO2"] * co2_f + GWP_100["CH4"] * ch4_f + GWP_100["N2O"] * n2o_f
