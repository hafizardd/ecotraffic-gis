"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/context/LanguageContext";
import { NAV_ITEMS, isNavActive } from "./navigation";

export default function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useLanguage();
  const pathname = usePathname();

  return (
    <nav
      aria-label={t("nav.label")}
      className="flex flex-col gap-0.5 p-2 md:p-3"
    >
      {NAV_ITEMS.map(({ href, labelKey, icon: Icon }) => {
        const active = isNavActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
            className="flex h-11 items-center gap-2.5 rounded-md px-3 font-heading text-sm font-medium tracking-wide text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground md:h-9"
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{t(labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
