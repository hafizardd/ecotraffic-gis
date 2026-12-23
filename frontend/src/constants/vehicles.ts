import { Bike, Bus, Car, Truck } from "lucide-react";

export const VEHICLES = [
  { key: "car", labelKey: "veh.car", Icon: Car, color: "var(--v-car)" },
  {
    key: "motorcycle",
    labelKey: "veh.motorcycle",
    Icon: Bike,
    color: "var(--v-motorcycle)",
  },
  { key: "bus", labelKey: "veh.bus", Icon: Bus, color: "var(--v-bus)" },
  { key: "truck", labelKey: "veh.truck", Icon: Truck, color: "var(--v-truck)" },
] as const;
