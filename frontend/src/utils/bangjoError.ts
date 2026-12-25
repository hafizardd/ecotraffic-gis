import { BangJoRequestError } from "@/services/api";

// Per-minute Groq limits recover within ~60s; anything beyond 2 minutes is
// treated as a long/daily limit so users are never told to "wait a minute".
const SHORT_RATE_LIMIT_MAX_SECONDS = 120;

export function formatBangJoError(
  error: unknown,
  aborted: boolean,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  if (aborted) {
    return t("chat.error.timeout");
  }
  if (error instanceof BangJoRequestError && error.status === 429) {
    if (
      error.retryAfterSeconds !== null &&
      error.retryAfterSeconds <= SHORT_RATE_LIMIT_MAX_SECONDS
    ) {
      return t("chat.error.rateLimitShort", {
        seconds: error.retryAfterSeconds,
      });
    }
    return t("chat.error.rateLimitLong");
  }
  if (error instanceof Error) {
    return t("chat.error.request");
  }
  return t("chat.error.unavailable");
}
