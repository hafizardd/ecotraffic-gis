import type { Metadata } from "next";
import EmisiTrenPage from "@/components/Pages/EmisiTrenPage";

export const metadata: Metadata = {
  title: "Emisi & Tren",
};

export default function EmisiPage() {
  return <EmisiTrenPage />;
}
