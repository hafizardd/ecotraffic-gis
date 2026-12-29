"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useLanguage } from "@/context/LanguageContext";
import { NAV_ITEMS, isNavActive } from "./navigation";

export default function NavList({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useLanguage();
  const pathname = usePathname();

  return (
    <nav
      aria-label={t("nav.label")}
      className="flex flex-col gap-1 p-2 md:p-3 lg:p-1.5"
    >
      {NAV_ITEMS.map(({ href, labelKey, icon: Icon }) => {
        const active = isNavActive(pathname, href);
        const label = t(labelKey);
        return (
          <Tooltip key={href} disabled={!collapsed} type="label">
            <TooltipTrigger
              variant="nav"
              render={
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={onNavigate}
                  className="touch-manipulation select-none"
                />
              }
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span
                data-collapsed={collapsed ? "" : undefined}
                className="truncate transition-opacity duration-150 data-collapsed:opacity-0"
              >
                {label}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              {label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
