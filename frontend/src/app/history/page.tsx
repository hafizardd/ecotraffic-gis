import type { Metadata } from "next";
import RiwayatPage from "@/components/Pages/RiwayatPage";

export const metadata: Metadata = {
  title: "Riwayat",
};

export default function RiwayatRoutePage() {
  return <RiwayatPage />;
}
