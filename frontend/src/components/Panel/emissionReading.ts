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

export function vehicleCounts(update: EmissionUpdate | null): VehicleCounts | null {
    if (!update) return null;
    if (update.source === "tracking" && update.occupancy) return update.occupancy;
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
