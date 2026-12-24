import { WIB_TIME_ZONE } from "@/utils/wib";
import type { Language } from "./preferences";

export const EMPTY_VALUE = "—";

const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function getNumberFormatter(
  locale: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale}|${options.maximumFractionDigits ?? ""}|${options.signDisplay ?? ""}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    numberFormatters.set(key, formatter);
  }
  return formatter;
}

function getDateTimeFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${options.timeZone ?? ""}|${options.day ?? ""}|${options.month ?? ""}|${options.year ?? ""}|${options.hour ?? ""}|${options.minute ?? ""}|${options.second ?? ""}|${options.hourCycle ?? ""}`;
  let formatter = dateTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    dateTimeFormatters.set(key, formatter);
  }
  return formatter;
}

// Backend labels can still carry internal identifiers; the UI only shows human names.
export function stripInternalIds(value: string): string {
  return (
    value
      .replace(/\s*\([^)]*(?:SEG-\d+|CAM-\d+|atcs_[a-z0-9_]+)[^)]*\)/gi, "")
      .replace(/\b(?:SEG-\d+|CAM-\d+|atcs_[a-z0-9_]+)\b/gi, "")
      // Only gaps inside a line: newlines and indents are Markdown structure.
      .replace(/(?<=\S)[ \t]{2,}/g, " ")
      .trim()
  );
}

export function localeFor(lang: Language): string {
  return lang === "en" ? "en-GB" : "id-ID";
}

export function formatLocalizedNumber(
  value: number | null | undefined,
  lang: Language,
  maxFractionDigits = 2,
): string {
  if (value == null || !Number.isFinite(value)) {
    return EMPTY_VALUE;
  }
  return getNumberFormatter(localeFor(lang), {
    maximumFractionDigits: maxFractionDigits,
  }).format(value);
}

export function formatG(
  value: number | null | undefined,
  lang: Language,
): string {
  if (value == null || !Number.isFinite(value)) {
    return EMPTY_VALUE;
  }
  // Zero is reserved for a true zero, so a trace amount says "less than".
  if (value > 0 && value < 0.005) {
    return `<${formatLocalizedNumber(0.01, lang, 2)}`;
  }
  let digits = 2;
  if (value >= 100) {
    digits = 0;
  } else if (value >= 10) {
    digits = 1;
  }
  return formatLocalizedNumber(value, lang, digits);
}

export function formatKg(
  value: number | null | undefined,
  lang: Language,
): string {
  if (value == null || !Number.isFinite(value)) {
    return EMPTY_VALUE;
  }
  if (value > 0 && value < 0.0005) {
    return `<${formatLocalizedNumber(0.001, lang, 3)}`;
  }
  let digits = 3;
  if (value >= 10) {
    digits = 1;
  } else if (value >= 1) {
    digits = 2;
  }
  return formatLocalizedNumber(value, lang, digits);
}

export function formatTimeWib(
  value: string | number | null | undefined,
  lang: Language,
  withSeconds = false,
): string | null {
  if (value == null) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return getDateTimeFormatter(localeFor(lang), {
    timeZone: WIB_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(date);
}

export function formatDateWib(
  value: string | number | null | undefined,
  lang: Language,
  withYear = true,
): string {
  if (value == null) {
    return EMPTY_VALUE;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return EMPTY_VALUE;
  }
  return getDateTimeFormatter(localeFor(lang), {
    timeZone: WIB_TIME_ZONE,
    day: "2-digit",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(date);
}

export function formatDateTimeWib(
  value: string | number | null | undefined,
  lang: Language,
): string {
  const date = formatDateWib(value, lang);
  const time = formatTimeWib(value, lang);
  return date === EMPTY_VALUE || time == null
    ? EMPTY_VALUE
    : `${date} · ${time}`;
}

export function formatWindowRangeWib(
  from: string | number | null | undefined,
  to: string | number | null | undefined,
  lang: Language,
): string {
  if (from == null || to == null) {
    return EMPTY_VALUE;
  }
  const start = new Date(from);
  const end = new Date(to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return EMPTY_VALUE;
  }
  const startDate = formatDateWib(from, lang, false);
  const endDate = formatDateWib(to, lang, false);
  const startTime = formatTimeWib(from, lang);
  const endTime = formatTimeWib(to, lang);
  if (startDate !== endDate) {
    return `${formatDateWib(from, lang)} ${startTime} – ${formatDateWib(to, lang)} ${endTime}`;
  }
  return `${startDate} · ${startTime}–${endTime}`;
}

export function formatSignedPercent(
  value: number | null | undefined,
  lang: Language,
): string {
  if (value == null || !Number.isFinite(value)) {
    return EMPTY_VALUE;
  }
  const formatted = getNumberFormatter(localeFor(lang), {
    maximumFractionDigits: 1,
    signDisplay: "exceptZero",
  }).format(value);
  return `${formatted}%`;
}

export function formatSharePercent(
  ratio: number | null | undefined,
  lang: Language,
): string {
  if (ratio == null || !Number.isFinite(ratio)) {
    return EMPTY_VALUE;
  }
  if (ratio > 0 && ratio < 0.001) {
    return lang === "en" ? "<0.1%" : "<0,1%";
  }
  return `${formatLocalizedNumber(ratio * 100, lang, 1)}%`;
}

export function formatBucketLabel(
  bucket: string | null | undefined,
  lang: Language,
): string {
  if (!bucket) {
    return EMPTY_VALUE;
  }
  const match = /^(\d+)([mh])$/i.exec(bucket.trim());
  if (!match) {
    return bucket;
  }
  const n = Number(match[1]);
  if (match[2].toLowerCase() === "m") {
    return `${n} ${lang === "en" ? "min" : "mnt"}`;
  }
  if (lang === "en") {
    return n === 1 ? "1 hour" : `${n} hours`;
  }
  return `${n} jam`;
}

// Same adaptive tick granularity as fmtChartTickId, localized and in WIB.
export function formatChartTick(
  value: string | number | null | undefined,
  lang: Language,
  from?: string | null,
  to?: string | null,
): string {
  if (value == null) {
    return EMPTY_VALUE;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return EMPTY_VALUE;
  }
  const start = from ? Date.parse(from) : Number.NaN;
  const end = to ? Date.parse(to) : Number.NaN;
  const duration =
    Number.isFinite(start) && Number.isFinite(end) ? Math.abs(end - start) : 0;
  if (duration <= 24 * 3600000) {
    return formatTimeWib(value, lang, false) ?? EMPTY_VALUE;
  }
  const options: Intl.DateTimeFormatOptions = {
    timeZone: WIB_TIME_ZONE,
    day: "2-digit",
    month: "short",
    ...(duration > 7 * 86400000
      ? {}
      : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  };
  return getDateTimeFormatter(localeFor(lang), options).format(date);
}
