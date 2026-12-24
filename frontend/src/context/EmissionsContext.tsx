"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import useEmissions from "@/hooks/useEmissions";
import { type EmissionUpdate, type RealtimeSegmentEmission } from "@/types";

type ConnectionStatus = "connecting" | "connected" | "disconnected";

interface EmissionsConnectionValue {
  connectionStatus: ConnectionStatus;
  lastMessageAt: string | null;
  error: string | null;
}

const ConnectionContext = createContext<EmissionsConnectionValue | null>(null);
const CameraEmissionsContext = createContext<Map<
  string,
  EmissionUpdate
> | null>(null);
const SegmentEmissionsContext = createContext<Map<
  string,
  RealtimeSegmentEmission
> | null>(null);

export function EmissionsProvider({ children }: { children: ReactNode }) {
  const {
    emissionMap,
    segmentEmissionMap,
    connectionStatus,
    lastMessageAt,
    error,
  } = useEmissions();

  const connection = useMemo(
    () => ({ connectionStatus, lastMessageAt, error }),
    [connectionStatus, lastMessageAt, error],
  );

  return (
    <ConnectionContext.Provider value={connection}>
      <CameraEmissionsContext.Provider value={emissionMap}>
        <SegmentEmissionsContext.Provider value={segmentEmissionMap}>
          {children}
        </SegmentEmissionsContext.Provider>
      </CameraEmissionsContext.Provider>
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

export function useCameraEmissionMap(): Map<string, EmissionUpdate> {
  const context = useContext(CameraEmissionsContext);
  if (!context) {
    throw new Error(
      "useCameraEmissionMap must be used within EmissionsProvider",
    );
  }
  return context;
}

export function useSegmentEmissionMap(): Map<string, RealtimeSegmentEmission> {
  const context = useContext(SegmentEmissionsContext);
  if (!context) {
    throw new Error(
      "useSegmentEmissionMap must be used within EmissionsProvider",
    );
  }
  return context;
}
