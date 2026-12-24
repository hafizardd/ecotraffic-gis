// Single-CCTV question keys for Bang Jo. Text lives in i18n/chat.ts so the
// question sent to the backend follows the selected language.

export const SUGGESTED_QUESTION_KEYS = [
  "chat.questions.co2Trend",
  "chat.questions.about",
  "chat.questions.currentTraffic",
] as const;

export function questionTexts(
  keys: readonly string[],
  t: (key: string) => string,
): string[] {
  return keys.map((key) => t(key));
}
