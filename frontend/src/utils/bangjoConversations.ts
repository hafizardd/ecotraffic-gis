import type {
  BangJoConversation,
  BangJoMessage,
  EmissionKey,
  EmissionUpdate,
  VehiclesInView,
} from "@/types";
import { toWibParts } from "./wib";

const DAY_MS = 86400000;

export interface BangJoTurn {
  id: string;
  question: BangJoMessage;
  answer?: BangJoMessage;
}

/** Pairs each question with the answer that followed it. */
export function toTurns(messages: BangJoMessage[]): BangJoTurn[] {
  const turns: BangJoTurn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (message.role === "user") {
      turns.push({ id: message.id, question: message });
    } else if (last) {
      last.answer = message;
    }
  }
  return turns;
}

/** Newest first, split by WIB day. Empty groups are left out. */
export function groupByDay(conversations: BangJoConversation[], now: number) {
  const today = toWibParts(new Date(now).toISOString()).date;
  const yesterday = toWibParts(new Date(now - DAY_MS).toISOString()).date;
  const sorted = conversations.toSorted((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
  const dayOf = (item: BangJoConversation) => toWibParts(item.updatedAt).date;
  return [
    {
      labelKey: "chat.history.today",
      items: sorted.filter((item) => dayOf(item) >= today),
    },
    {
      labelKey: "chat.history.yesterday",
      items: sorted.filter((item) => dayOf(item) === yesterday),
    },
    {
      labelKey: "chat.history.earlier",
      items: sorted.filter((item) => dayOf(item) < yesterday),
    },
  ].filter((group) => group.items.length > 0);
}

export function greetingKey(now: number): string {
  const hour = Number(toWibParts(new Date(now).toISOString()).time.slice(0, 2));
  if (hour >= 4 && hour < 11) {
    return "chat.greeting.morning";
  }
  if (hour >= 11 && hour < 15) {
    return "chat.greeting.midday";
  }
  if (hour >= 15 && hour < 18) {
    return "chat.greeting.afternoon";
  }
  return "chat.greeting.night";
}

const TREND_WORDS = /\b(tren(nya)?|trends?|grafik(nya)?|charts?|graphs?)\b/i;
const EMISSION_WORDS = /\b(emisi(nya)?|emissions?)\b/i;
// The chart holds emissions only, so it cannot answer these.
const TRAFFIC_WORDS =
  /\b(kendaraan|volume|arus|motor|mobil|bus|truk|vkt|vehicles?|traffic|motorcycles?|cars?|trucks?)\b/i;
const SERIES_WORDS: [EmissionKey, RegExp][] = [
  ["co2eq", /\bco2eq\b/i],
  ["co2", /\bco2\b/i],
  ["co", /\bco\b/i],
  ["nox", /\bnox\b/i],
  ["tsp", /\btsp\b/i],
  ["so2", /\bso2\b/i],
  ["hc", /\bhc\b/i],
  ["ch4", /\bch4\b/i],
  ["n2o", /\bn2o\b/i],
];

function namedSeries(text: string): EmissionKey[] {
  return SERIES_WORDS.filter(([, word]) => word.test(text)).map(([key]) => key);
}

/**
 * The series to chart under an answer; undefined when the question is not about
 * an emission trend. The answer decides which series, so the chart shows what
 * the text talks about. That also covers follow-ups such as "buat grafiknya",
 * which name no pollutant themselves.
 */
export function trendSeriesFor(
  question: string,
  answer: string,
): EmissionKey[] | undefined {
  // NFKC turns the subscript in CO₂ into a plain 2.
  const asked = question.normalize("NFKC");
  const inQuestion = namedSeries(asked);
  const asksEmission = inQuestion.length > 0 || EMISSION_WORDS.test(asked);
  if (
    !TREND_WORDS.test(asked) ||
    (!asksEmission && TRAFFIC_WORDS.test(asked))
  ) {
    return undefined;
  }
  const inAnswer = namedSeries(answer.normalize("NFKC"));
  if (inAnswer.length) {
    return inAnswer;
  }
  if (!asksEmission) {
    return undefined;
  }
  return inQuestion.length ? inQuestion : ["co2eq"];
}

// A fenced block, with the "Grafik sederhana:" line that introduces it.
const FENCED_BLOCK =
  /(?:^[^\n]*:[*_ \t]*\n\s*)?^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
const DRAWING = /[\u2500-\u259f\u25cf\u2022]|[-=_*#]{6,}/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*\|/m;

/**
 * Drops charts the model drew out of characters: their points are guesses, and
 * the recorded trend is charted under the answer instead.
 */
export function stripTextCharts(content: string): string {
  const stripped = content
    .replace(FENCED_BLOCK, (block, body: string) =>
      DRAWING.test(body) && !TABLE_RULE.test(body) ? "" : block,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return stripped || content;
}

const CURRENT_WORDS = /\b(sekarang|saat ini|now|current|currently)\b/i;

export function asksAboutNow(question: string): boolean {
  return CURRENT_WORDS.test(question);
}

// A saved reading can be old, and everything that uses this claims to be live.
const READING_MAX_AGE_MS = 60_000;

/** Vehicles the camera sees; undefined without a tracking reading this fresh. */
export function vehiclesInView(
  reading: EmissionUpdate | undefined,
  now: number,
): VehiclesInView | undefined {
  if (
    !reading?.occupancy ||
    now - Date.parse(reading.timestamp) > READING_MAX_AGE_MS
  ) {
    return undefined;
  }
  const { car = 0, motorcycle = 0, bus = 0, truck = 0 } = reading.occupancy;
  return {
    counts: { car, motorcycle, bus, truck },
    total: car + motorcycle + bus + truck,
    timestamp: reading.timestamp,
  };
}
