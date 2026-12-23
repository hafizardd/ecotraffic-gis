export type Theme = "dark" | "light";
export type Language = "id" | "en";

export const THEME_KEY = "ecotraffic.theme";
export const LANG_KEY = "ecotraffic.lang";

export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light";
}

export function isLanguage(value: unknown): value is Language {
  return value === "id" || value === "en";
}

export function resolveTheme(
  urlValue: string | null | undefined,
  storedValue: string | null | undefined,
  prefersLight: boolean,
): Theme {
  if (isTheme(urlValue)) {
    return urlValue;
  }
  if (isTheme(storedValue)) {
    return storedValue;
  }
  return prefersLight ? "light" : "dark";
}

export function resolveLanguage(
  urlValue: string | null | undefined,
  storedValue: string | null | undefined,
): Language {
  if (isLanguage(urlValue)) {
    return urlValue;
  }
  if (isLanguage(storedValue)) {
    return storedValue;
  }
  return "id";
}

export function interpolate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
