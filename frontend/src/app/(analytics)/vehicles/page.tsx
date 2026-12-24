import type { Metadata } from "next";
import KendaraanPage from "@/components/Pages/KendaraanPage";

export const metadata: Metadata = {
  title: "Kendaraan",
};

export default function KendaraanRoutePage() {
  return <KendaraanPage />;
}
