"use client";

import type { CSSProperties } from "react";
import { VEHICLES } from "@/constants/vehicles";
import { useCameraEmissions } from "@/hooks/useLiveEmissions";
import useNow from "@/hooks/useNow";
import type { VehicleKey, VehiclesInView } from "@/types";
import { vehiclesInView } from "@/utils/bangjoConversations";

const SHAPES: Record<VehicleKey, string> = {
  motorcycle: "h-1.5 w-2",
  car: "h-2 w-4",
  truck: "h-3 w-6",
  bus: "h-3 w-8",
};
const MAX_PER_CLASS = 12;

/** What the camera sees now, or undefined when its last reading is old. */
export function useVehiclesInView(): VehiclesInView | undefined {
  const now = useNow();
  const reading = Object.values(useCameraEmissions())[0];
  return now === null ? undefined : vehiclesInView(reading, now);
}

/** One mark per vehicle: driving past, pulling up at a red light, or parked. */
export default function BangJoStreet({
  vehicles,
  motion,
}: {
  vehicles: VehiclesInView;
  motion: "drive" | "queue" | "none";
}) {
  const marks = VEHICLES.flatMap(({ key }, lane) =>
    Array.from(
      { length: Math.min(vehicles.counts[key], MAX_PER_CLASS) },
      (_, index) => ({
        id: `${key}-${index}`,
        kind: key,
        // The golden ratio spreads any number of vehicles evenly.
        spread: ((index + lane * 0.4) * 0.618) % 1,
        time: 14 + lane * 3 + (index % 3) * 2,
      }),
    ),
  );

  if (motion === "drive") {
    return (
      <span
        aria-hidden="true"
        className="@container relative block h-6 w-full overflow-hidden border-b border-border-strong"
      >
        {marks.map(({ id, kind, spread, time }) => (
          <span
            key={id}
            className={`street-vehicle data-swatch absolute bottom-0 left-0 rounded-t-sm ${SHAPES[kind]}`}
            style={
              {
                "--swatch": `var(--v-${kind})`,
                "--lane-time": `${time}s`,
                "--lane-delay": `${-spread * 20}s`,
                "--lane-x": `${spread * 95}%`,
              } as CSSProperties
            }
          />
        ))}
      </span>
    );
  }

  const queued = marks.toSorted((a, b) => a.spread - b.spread);
  return (
    <span
      aria-hidden="true"
      data-queue={motion === "queue"}
      className="@container flex w-full flex-wrap items-end gap-1 data-[queue=true]:h-3 data-[queue=true]:flex-nowrap data-[queue=true]:overflow-hidden"
    >
      {queued.map(({ id, kind }, index) => (
        <span
          key={id}
          className={`data-swatch shrink-0 rounded-t-sm ${SHAPES[kind]} ${motion === "queue" ? "street-arrival" : ""}`}
          style={
            {
              "--swatch": `var(--v-${kind})`,
              "--lane-delay": `${index * 350}ms`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
