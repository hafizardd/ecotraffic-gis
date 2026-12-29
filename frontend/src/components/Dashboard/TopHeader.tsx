"use client";

import Link from "next/link";
import { Bot, Moon, PanelLeft, Sun } from "lucide-react";
import BrandLogo from "@/components/ui/BrandLogo";
import { useLanguage } from "@/context/LanguageContext";
import { useTheme } from "@/context/ThemeContext";
import { LOCATION_LINE } from "@/constants/location";
import ConnectionStatus from "./ConnectionStatus";
import MobileNav from "./MobileNav";

const CELL =
  "flex shrink-0 items-center justify-center border-l font-heading text-sm font-medium transition-colors duration-150 -outline-offset-2!";

export default function TopHeader({
  sidebarOpen,
  onSidebarToggle,
  onBangJoOpen,
}: {
  sidebarOpen: boolean;
  onSidebarToggle: () => void;
  onBangJoOpen: () => void;
}) {
  const { t, lang, setLang } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const themeLabel = t(theme === "dark" ? "theme.light" : "theme.dark");
  const sidebarLabel = t(sidebarOpen ? "nav.collapse" : "nav.expand");
  const nextLang = lang === "id" ? "en" : "id";

  return (
    <header className="shrink-0 border-b px-safe pt-safe">
      <div className="flex flex-wrap items-stretch md:h-12 md:flex-nowrap">
        <MobileNav />
        <button
          type="button"
          className="hidden h-12 w-12 shrink-0 place-items-center border-r transition-colors duration-150 -outline-offset-2! hover:bg-accent active:bg-pressed active:duration-0 lg:grid"
          aria-label={sidebarLabel}
          title={sidebarLabel}
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
          onClick={onSidebarToggle}
        >
          <PanelLeft className="size-4" aria-hidden="true" />
        </button>
        <Link
          href="/"
          className="flex h-12 min-w-0 flex-1 items-center gap-2 px-3 font-heading text-base font-medium whitespace-nowrap transition-colors duration-150 -outline-offset-2! hover:bg-accent active:bg-pressed active:duration-0 md:flex-none lg:w-48 lg:shrink-0 lg:border-r lg:px-4"
        >
          <BrandLogo size={24} className="shrink-0" />
          <span className="truncate">EcoTraffic GIS</span>
        </Link>
        <div className="order-last flex h-9 w-full min-w-0 items-center gap-6 border-t px-4 md:order-none md:h-12 md:w-auto md:flex-1 md:border-t-0 md:px-5">
          <span className="hidden truncate text-sm md:inline">
            {LOCATION_LINE}
          </span>
          <ConnectionStatus className="min-w-0" />
        </div>
        <div className="ml-auto flex h-12 shrink-0 items-stretch">
          <button
            type="button"
            className={`${CELL} w-12 hover:bg-accent active:bg-pressed active:duration-0`}
            aria-label={themeLabel}
            title={themeLabel}
            onClick={toggleTheme}
          >
            {theme === "dark" ? (
              <Moon className="size-4" aria-hidden="true" />
            ) : (
              <Sun className="size-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className={`${CELL} w-12 hover:bg-accent active:bg-pressed active:duration-0`}
            aria-label={t(`lang.${nextLang}`)}
            title={t(`lang.${nextLang}`)}
            onClick={() => setLang(nextLang)}
          >
            {lang.toUpperCase()}
          </button>
          <button
            type="button"
            className={`${CELL} w-12 gap-2 border-l-0 bg-primary text-primary-foreground hover:bg-primary/85 active:bg-primary/75 active:duration-0 md:w-auto md:px-4`}
            aria-label={t("bangjo.open")}
            title={`${t("bangjo.open")} (Ctrl K)`}
            aria-haspopup="dialog"
            onClick={onBangJoOpen}
          >
            <Bot className="size-4" aria-hidden="true" />
            <span className="hidden md:inline">{t("bangjo.open")}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
