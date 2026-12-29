"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import useEmissions from "@/hooks/useEmissions";

type ConnectionStatus = "connecting" | "connected" | "disconnected";

interface EmissionsConnectionValue {
  connectionStatus: ConnectionStatus;
  lastMessageAt: string | null;
  error: string | null;
  hydrated: boolean;
}

const ConnectionContext = createContext<EmissionsConnectionValue | null>(null);
export function EmissionsProvider({ children }: { children: ReactNode }) {
  const { connectionStatus, lastMessageAt, error, hydrated } = useEmissions();

  const connection = useMemo(
    () => ({ connectionStatus, lastMessageAt, error, hydrated }),
    [connectionStatus, lastMessageAt, error, hydrated],
  );

  return (
    <ConnectionContext.Provider value={connection}>
      {children}
    </ConnectionContext.Provider>
  );
}

export function useEmissionsConnection(): EmissionsConnectionValue {
  const context = useContext(ConnectionContext);
  if (!context) {
    throw new Error(
      "useEmissionsConnection must be used within EmissionsProvider",
    );
  }
  return context;
}
