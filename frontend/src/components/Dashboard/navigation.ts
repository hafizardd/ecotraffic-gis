import {
  CarFront,
  History,
  MonitorPlay,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export type ActiveView = "live" | "emisi" | "kendaraan" | "riwayat";

export const NAV_ITEMS: {
  view: ActiveView;
  labelKey: string;
  Icon: LucideIcon;
}[] = [
  { view: "live", labelKey: "nav.live", Icon: MonitorPlay },
  { view: "emisi", labelKey: "nav.emisi", Icon: TrendingUp },
  { view: "kendaraan", labelKey: "nav.kendaraan", Icon: CarFront },
  { view: "riwayat", labelKey: "nav.riwayat", Icon: History },
];
