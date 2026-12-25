import { calculateCo2eq } from "@/constants/emissions";
import type { EmissionUpdate } from "@/types";

export type EmissionReading = Record<string, number | undefined>;
export type VehicleCounts = Record<string, number | undefined>;

// Tracking updates carry per-pollutant instant rates and occupancy counts;
// aggregated/snapshot updates carry the same fields on the update itself.
export function emissionReading(update: EmissionUpdate): EmissionReading {
  return (update.source === "tracking" && update.instant_emission
    ? update.instant_emission
    : update) as unknown as EmissionReading;
}

export function vehicleCounts(
  update: EmissionUpdate | null,
): VehicleCounts | null {
  if (!update) {
    return null;
  }
  if (update.source === "tracking" && update.occupancy) {
    return update.occupancy;
  }
  return {
    car: update.car,
    motorcycle: update.motorcycle,
    bus: update.bus,
    truck: update.truck,
  };
}

export function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// Reads a rate field and falls back to IPCC AR6 GWP100 for CO2eq when an
// older/cached WS payload predates the backend rollout.
export function readEmissionRate(
  reading: EmissionReading,
  field: string,
): number | null {
  const direct = finiteNumber(reading[field]);
  if (direct !== null) {
    return direct;
  }
  if (field === "total_co2eq_g_per_min") {
    return calculateCo2eq(
      reading.total_co2_g_per_min,
      reading.total_ch4_g_per_min,
      reading.total_n2o_g_per_min,
    );
  }
  if (field === "total_co2eq_kg_per_hr") {
    return calculateCo2eq(
      reading.total_co2_kg_per_hr,
      reading.total_ch4_kg_per_hr,
      reading.total_n2o_kg_per_hr,
    );
  }
  return null;
}
