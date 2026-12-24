import type { Metadata } from "next";
import LiveMonitorPage from "@/components/Live/LiveMonitorPage";

export const metadata: Metadata = {
  title: {
    absolute: "Live Monitor · EcoTraffic GIS",
  },
};

export default function HomePage() {
  return <LiveMonitorPage />;
}
