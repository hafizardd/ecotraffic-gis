import { z } from "zod";
import type {
  BangJoMessage,
  EmissionUpdate,
  RealtimeSegmentEmission,
  SegmentUpdate,
} from "@/types";

const nullableFiniteNumber = z.number().finite().nullable();

const pollutantRatesSchema = z.object({
  tsp: nullableFiniteNumber,
  co: nullableFiniteNumber,
  nox: nullableFiniteNumber,
  so2: nullableFiniteNumber,
  hc: nullableFiniteNumber,
  co2: nullableFiniteNumber,
  ch4: nullableFiniteNumber,
  n2o: nullableFiniteNumber,
  co2eq: nullableFiniteNumber.optional(),
});

const realtimeSegmentSchema = z.object({
  segment_id: z.string(),
  corridor_id: z.string(),
  observed_at: z.string(),
  processed_at: z.string(),
  emissions_kg_h: pollutantRatesSchema,
});

export function isValidRealtimeSegment(
  value: unknown,
): value is RealtimeSegmentEmission {
  return realtimeSegmentSchema.safeParse(value).success;
}

const cameraEmissionMessageSchema = z
  .object({
    camera_id: z.string(),
    timestamp: z.string(),
    total_co2_g_per_min: z.number(),
    total_co2eq_g_per_min: z.number().finite().optional(),
  })
  .passthrough();

export function parseCameraEmissionMessage(
  value: unknown,
): EmissionUpdate | null {
  const parsed = cameraEmissionMessageSchema.safeParse(value);
  return parsed.success ? (value as EmissionUpdate) : null;
}

const segmentUpdateMessageSchema = z.object({
  type: z.literal("segment_update"),
  segment_id: z.string(),
  data: z.record(z.string(), z.unknown()),
});

export function parseSegmentUpdateMessage(
  value: unknown,
): SegmentUpdate | null {
  const parsed = segmentUpdateMessageSchema.safeParse(value);
  return parsed.success ? (value as SegmentUpdate) : null;
}

const bangJoStoredMessageSchema = z
  .object({
    id: z.string().optional(),
    role: z.enum(["user", "assistant"]).optional(),
    content: z.string(),
    timestamp: z.string().optional(),
  })
  .passthrough();

export function parseStoredBangJoMessages(raw: string | null): BangJoMessage[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is BangJoMessage =>
        bangJoStoredMessageSchema.safeParse(item).success,
    );
  } catch {
    return [];
  }
}
