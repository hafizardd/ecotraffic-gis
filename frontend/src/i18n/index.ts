import { common } from "./common";
import { analytics } from "./analytics";
import { chat } from "./chat";
import { interpolate, type Language } from "./preferences";

export type { Language, Theme } from "./preferences";

export type Dictionary = Record<string, string>;

export const DICTIONARIES: Record<Language, Dictionary> = {
    id: { ...common.id, ...analytics.id, ...chat.id },
    en: { ...common.en, ...analytics.en, ...chat.en },
};

export function translate(
    lang: Language,
    key: string,
    vars?: Record<string, string | number>,
): string {
    const template = DICTIONARIES[lang]?.[key] ?? DICTIONARIES.id[key] ?? key;
    return interpolate(template, vars);
}
