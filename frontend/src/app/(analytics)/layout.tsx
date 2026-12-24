import type { ReactNode } from "react";
import { EmissionAnalyticsProvider } from "@/context/EmissionAnalyticsContext";

export default function AnalyticsLayout({ children }: { children: ReactNode }) {
  return <EmissionAnalyticsProvider>{children}</EmissionAnalyticsProvider>;
}
