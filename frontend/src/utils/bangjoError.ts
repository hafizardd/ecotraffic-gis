// Per-minute Groq limits recover within ~60s; anything beyond 2 minutes is
// treated as a long/daily limit so users are never told to "wait a minute".
const SHORT_RATE_LIMIT_MAX_SECONDS = 120;

export class BangJoRequestError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status: number,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "BangJoRequestError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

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
