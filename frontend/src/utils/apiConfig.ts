export function normalizeBaseUrl(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") {
    return "";
  }
  return trimmed.replace(/\/+$/, "");
}

export function deriveWsUrl(
  explicitWsUrl: string | undefined,
  apiBase: string,
): string {
  const normalized = normalizeBaseUrl(explicitWsUrl);
  if (normalized) {
    return normalized;
  }
  if (!apiBase) {
    return "";
  }
  if (apiBase.startsWith("https://")) {
    return `wss://${apiBase.slice("https://".length)}`;
  }
  if (apiBase.startsWith("http://")) {
    return `ws://${apiBase.slice("http://".length)}`;
  }
  return "";
}
