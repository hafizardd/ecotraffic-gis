"use client";

import { EmissionsProvider } from "@/context/EmissionsContext";
import DashboardShell from "@/components/Dashboard/DashboardShell";

export default function Home() {
  return (
    <EmissionsProvider>
      <DashboardShell />
    </EmissionsProvider>
  );
}
