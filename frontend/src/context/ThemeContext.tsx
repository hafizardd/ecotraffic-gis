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
import {
  isTheme,
  resolveTheme,
  THEME_KEY,
  type Theme,
} from "@/i18n/preferences";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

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

const BROWSER_COLORS: Record<Theme, string> = {
  light: "#fbfbf8",
  dark: "#101013",
};

// Reading layout applies the new colours while transitions are off, so nothing
// fades late behind the rest of the page.
function switchDocumentTheme(next: Theme) {
  const root = document.documentElement;
  root.toggleAttribute("data-theme-switching", true);
  root.dataset.theme = next;
  root.getBoundingClientRect();
  root.toggleAttribute("data-theme-switching", false);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("dark");

  const applyTheme = useCallback((next: Theme, persist: boolean) => {
    switchDocumentTheme(next);
    if (persist) {
      storageSet(THEME_KEY, next);
    }
    setTheme(next);
  }, []);

  const changeTheme = useCallback(
    (next: Theme) => {
      applyTheme(next, true);
    },
    [applyTheme],
  );

  const toggleTheme = useCallback(() => {
    applyTheme(theme === "dark" ? "light" : "dark", true);
  }, [applyTheme, theme]);

  useEffect(() => {
    const url = new URLSearchParams(window.location.search);
    const urlTheme = url.get("theme");
    const stored = storageGet(THEME_KEY);
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const resolved = resolveTheme(urlTheme, stored, media.matches);
    // The inline head script already set data-theme; re-applying the same
    // value is a no-op and keeps state in sync if the script did not run.
    switchDocumentTheme(resolved);
    const timer = window.setTimeout(() => setTheme(resolved), 0);

    const onSystemChange = (event: MediaQueryListEvent) => {
      if (isTheme(urlTheme) || isTheme(storageGet(THEME_KEY))) {
        return;
      }
      const next: Theme = event.matches ? "light" : "dark";
      switchDocumentTheme(next);
      setTheme(next);
    };
    media.addEventListener("change", onSystemChange);
    return () => {
      window.clearTimeout(timer);
      media.removeEventListener("change", onSystemChange);
    };
  }, []);

  useEffect(() => {
    for (const tag of document.querySelectorAll('meta[name="theme-color"]')) {
      tag.setAttribute("content", BROWSER_COLORS[theme]);
    }
  }, [theme]);

  const value = useMemo(
    () => ({ theme, setTheme: changeTheme, toggleTheme }),
    [theme, changeTheme, toggleTheme],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
