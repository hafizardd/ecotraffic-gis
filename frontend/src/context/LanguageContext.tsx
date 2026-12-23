"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { translate } from "@/i18n";
import { LANG_KEY, resolveLanguage, type Language } from "@/i18n/preferences";

interface LanguageContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage may be unavailable */
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Language>("id");

  const changeLang = useCallback((next: Language) => {
    document.documentElement.lang = next;
    storageSet(LANG_KEY, next);
    setLang(next);
  }, []);

  const toggleLang = useCallback(() => {
    const next: Language = lang === "id" ? "en" : "id";
    document.documentElement.lang = next;
    storageSet(LANG_KEY, next);
    setLang(next);
  }, [lang]);

  useEffect(() => {
    const url = new URLSearchParams(window.location.search);
    const stored = storageGet(LANG_KEY);
    const resolved = resolveLanguage(url.get("lang"), stored);
    document.documentElement.lang = resolved;
    const timer = window.setTimeout(() => setLang(resolved), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      translate(lang, key, vars),
    [lang],
  );
  const value = useMemo(
    () => ({ lang, setLang: changeLang, toggleLang, t }),
    [lang, changeLang, toggleLang, t],
  );
  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within LanguageProvider");
  }
  return context;
}
