"use client";

import { Bot, Moon, PanelLeft, Sun } from "lucide-react";
import BrandLogo from "@/components/ui/BrandLogo";
import { useLanguage } from "@/context/LanguageContext";
import { useTheme } from "@/context/ThemeContext";
import { LOCATION_LINE } from "@/constants/location";
import { requestBangJoOpen } from "@/utils/selectionStore";
import ConnectionStatus from "./ConnectionStatus";
import MobileNav from "./MobileNav";
import type { ActiveView } from "./navigation";

const CELL =
  "flex shrink-0 items-center justify-center border-l font-heading text-sm font-medium transition-colors duration-150 -outline-offset-2!";

export default function TopHeader({
  activeView,
  onViewChange,
  sidebarOpen,
  onSidebarToggle,
}: {
  activeView: ActiveView;
  onViewChange: (view: ActiveView) => void;
  sidebarOpen: boolean;
  onSidebarToggle: () => void;
}) {
  const { t, lang, setLang } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const themeLabel = t(theme === "dark" ? "theme.light" : "theme.dark");
  const sidebarLabel = t(sidebarOpen ? "nav.collapse" : "nav.expand");
  const nextLang = lang === "id" ? "en" : "id";

  return (
    <header className="shrink-0 border-b pt-[env(safe-area-inset-top)]">
      <div className="flex h-12 items-stretch">
        <MobileNav activeView={activeView} onViewChange={onViewChange} />
        <button
          type="button"
          className="hidden w-12 shrink-0 place-items-center border-r transition-colors duration-150 -outline-offset-2! hover:bg-accent lg:grid"
          aria-label={sidebarLabel}
          title={sidebarLabel}
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
          onClick={onSidebarToggle}
        >
          <PanelLeft className="size-4" aria-hidden="true" />
        </button>
        <div className="flex min-w-0 items-center gap-2 px-3 font-heading text-base font-medium whitespace-nowrap lg:w-48 lg:shrink-0 lg:border-r lg:px-4">
          <BrandLogo size={24} />
          <span className="truncate">EcoTraffic GIS</span>
        </div>
        <div className="hidden min-w-0 flex-1 items-center gap-6 px-5 md:flex">
          <span className="truncate text-sm">{LOCATION_LINE}</span>
          <ConnectionStatus className="min-w-0" />
        </div>
        <div className="ml-auto flex items-stretch">
          <button
            type="button"
            className={`${CELL} w-12 hover:bg-accent`}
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
            className={`${CELL} w-12 hover:bg-accent`}
            aria-label={t(`lang.${nextLang}`)}
            title={t(`lang.${nextLang}`)}
            onClick={() => setLang(nextLang)}
          >
            {lang.toUpperCase()}
          </button>
          <button
            type="button"
            className={`${CELL} w-12 gap-2 border-l-0 bg-primary text-primary-foreground hover:bg-primary/85 md:w-auto md:px-4`}
            aria-label={t("bangjo.open")}
            aria-haspopup="dialog"
            onClick={requestBangJoOpen}
          >
            <Bot className="size-4" aria-hidden="true" />
            <span className="hidden md:inline">{t("bangjo.open")}</span>
          </button>
        </div>
      </div>
      <ConnectionStatus className="h-9 border-t px-4 md:hidden" />
    </header>
  );
}
