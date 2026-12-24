import {
  Activity,
  CarFront,
  History,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export type NavHref = "/" | "/emissions" | "/vehicles" | "/history";

export interface NavItem {
  href: NavHref;
  labelKey: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/", labelKey: "nav.live", icon: Activity },
  { href: "/emissions", labelKey: "nav.emisi", icon: TrendingUp },
  { href: "/vehicles", labelKey: "nav.kendaraan", icon: CarFront },
  { href: "/history", labelKey: "nav.riwayat", icon: History },
];

export function normalizePath(pathname: string | null): string {
  if (!pathname || pathname === "/") {
    return "/";
  }
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export function isNavActive(pathname: string | null, href: NavHref): boolean {
  const current = normalizePath(pathname);
  if (href === "/") {
    return current === "/";
  }
  return current === href || current.startsWith(`${href}/`);
}

export function findNavItem(pathname: string | null): NavItem {
  return (
    NAV_ITEMS.find((item) => isNavActive(pathname, item.href)) ?? NAV_ITEMS[0]
  );
}
