export type ActiveView = "live" | "emisi" | "kendaraan" | "riwayat";

export const NAV_ITEMS: { view: ActiveView; labelKey: string }[] = [
  { view: "live", labelKey: "nav.live" },
  { view: "emisi", labelKey: "nav.emisi" },
  { view: "kendaraan", labelKey: "nav.kendaraan" },
  { view: "riwayat", labelKey: "nav.riwayat" },
];
