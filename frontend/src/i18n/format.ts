import type { Language } from "./preferences";

export const EMPTY_VALUE = "—";

export function localeFor(lang: Language): string {
    return lang === "en" ? "en-GB" : "id-ID";
}

export function formatLocalizedNumber(
    value: number | null | undefined,
    lang: Language,
    maxFractionDigits = 2,
): string {
    if (value == null || !Number.isFinite(value)) return EMPTY_VALUE;
    return new Intl.NumberFormat(localeFor(lang), { maximumFractionDigits: maxFractionDigits }).format(value);
}

export function formatG(value: number | null | undefined, lang: Language): string {
    if (value == null || !Number.isFinite(value)) return EMPTY_VALUE;
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return formatLocalizedNumber(value, lang, digits);
}

export function formatKg(value: number | null | undefined, lang: Language): string {
    if (value == null || !Number.isFinite(value)) return EMPTY_VALUE;
    const digits = value >= 10 ? 1 : value >= 1 ? 2 : 3;
    return formatLocalizedNumber(value, lang, digits);
}

export function formatTimeWib(
    value: string | number | null | undefined,
    lang: Language,
    withSeconds = false,
): string | null {
    if (value == null) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(localeFor(lang), {
        timeZone: "Asia/Jakarta",
        hour: "2-digit",
        minute: "2-digit",
        ...(withSeconds ? { second: "2-digit" } : {}),
        hourCycle: "h23",
    }).format(date);
}
