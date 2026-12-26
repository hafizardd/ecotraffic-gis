import { z } from "zod";
import type {
  BangJoConversation,
  EmissionUpdate,
  RealtimeSegmentEmission,
  SegmentUpdate,
} from "@/types";

const EMISSION_KEYS = [
  "tsp",
  "co",
  "nox",
  "so2",
  "hc",
  "co2",
  "ch4",
  "n2o",
  "co2eq",
] as const;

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

const bangJoConversationsSchema = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    updatedAt: z.string(),
    messages: z.array(
      z.object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        citations: z
          .array(z.object({ label: z.string(), source: z.string().optional() }))
          .optional(),
        contextLabel: z.string().optional(),
        timestamp: z.string(),
        error: z.boolean().optional(),
        stopped: z.boolean().optional(),
        trendSeries: z.array(z.enum(EMISSION_KEYS)).optional(),
        seen: z
          .object({
            counts: z.object({
              car: z.number(),
              motorcycle: z.number(),
              bus: z.number(),
              truck: z.number(),
            }),
            total: z.number(),
            timestamp: z.string(),
          })
          .optional(),
      }),
    ),
  }),
);

export function parseStoredBangJoConversations(
  raw: string | null,
): BangJoConversation[] {
  if (!raw) {
    return [];
  }
  try {
    return bangJoConversationsSchema.parse(JSON.parse(raw));
  } catch {
    return [];
  }
}
