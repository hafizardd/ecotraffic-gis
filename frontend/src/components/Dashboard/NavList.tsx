"use client";

import { useLanguage } from "@/context/LanguageContext";
import { NAV_ITEMS, type ActiveView } from "./navigation";

export default function NavList({
  activeView,
  onViewChange,
}: {
  activeView: ActiveView;
  onViewChange: (view: ActiveView) => void;
}) {
  const { t } = useLanguage();
  return (
    <nav
      aria-label={t("nav.label")}
      className="flex flex-col gap-0.5 p-2 md:p-3"
    >
      {NAV_ITEMS.map(({ view, labelKey }) => (
        <button
          key={view}
          type="button"
          aria-current={activeView === view ? "page" : undefined}
          onClick={() => onViewChange(view)}
          className="flex h-11 items-center rounded-md px-3 font-heading text-sm font-medium tracking-[0.02em] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground md:h-9"
        >
          {t(labelKey)}
        </button>
      ))}
    </nav>
  );
}
