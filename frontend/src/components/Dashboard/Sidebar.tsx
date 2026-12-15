"use client";
import { useCallback, useEffect, useRef } from "react";
import { CarFront, ChevronsLeft, ChevronsRight, History, MonitorPlay, TrendingUp, X } from "lucide-react";
import type { ActiveView } from "./DashboardShell";
import { useLanguage } from "@/context/LanguageContext";
import BrandLogo from "@/components/ui/BrandLogo";

interface SidebarProps {
    open: boolean;
    mobileOpen: boolean;
    onToggle: () => void;
    onMobileClose: () => void;
    activeView: ActiveView;
    onViewChange: (view: ActiveView) => void;
}

const NAV_ITEMS: { key: string; Icon: typeof MonitorPlay; view: ActiveView }[] = [
    { key: "nav.live", Icon: MonitorPlay, view: "live" },
    { key: "nav.emisi", Icon: TrendingUp, view: "emisi" },
    { key: "nav.kendaraan", Icon: CarFront, view: "kendaraan" },
    { key: "nav.riwayat", Icon: History, view: "riwayat" },
];

export default function Sidebar({ open, mobileOpen, onToggle, onMobileClose, activeView, onViewChange }: SidebarProps) {
    const { t } = useLanguage();
    const sidebarRef = useRef<HTMLElement>(null);

    const closeMobileAndRestoreFocus = useCallback(() => {
        onMobileClose();
        window.requestAnimationFrame(() => document.getElementById("mobile-menu-trigger")?.focus());
    }, [onMobileClose]);

    useEffect(() => {
        if (!mobileOpen) return;
        const sidebar = sidebarRef.current;
        const focusables = () => Array.from(sidebar?.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? []);
        const activeItem = sidebar?.querySelector<HTMLElement>('[aria-current="page"]');
        window.requestAnimationFrame(() => (activeItem ?? focusables()[0])?.focus());
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                closeMobileAndRestoreFocus();
                return;
            }
            if (event.key !== "Tab") return;
            const items = focusables();
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [mobileOpen, closeMobileAndRestoreFocus]);

    return (
        <>
            <button
                type="button"
                className="scrim"
                data-open={mobileOpen}
                aria-label={t("nav.close")}
                tabIndex={mobileOpen ? 0 : -1}
                onClick={closeMobileAndRestoreFocus}
            />
            <aside
                ref={sidebarRef}
                id="primary-navigation"
                role={mobileOpen ? "dialog" : undefined}
                aria-modal={mobileOpen ? true : undefined}
                aria-label={t("nav.label")}
                data-open={mobileOpen}
                data-collapsed={!open}
                className="sidebar"
            >
                <div className="brand-row">
                    <span className="brand-mark" aria-hidden="true">
                        <BrandLogo size={30} />
                    </span>
                    <div className="brand-copy">
                        <strong>EcoTraffic GIS</strong>
                        <span>{t("brand.tag")}</span>
                    </div>
                    <button
                        type="button"
                        className="sidebar-close"
                        aria-label={t("nav.close")}
                        onClick={closeMobileAndRestoreFocus}
                    >
                        <X className="icon" aria-hidden="true" />
                    </button>
                </div>

                <div className="camera-card">
                    <div className="eyebrow">
                        <span className="dot live-dot" aria-hidden="true" />
                        <span>{t("camera.kicker")}</span>
                    </div>
                    <strong>{t("camera.name")}</strong>
                    <div className="camera-road">{t("camera.road")}</div>
                </div>

                <div className="nav-group">
                    <div className="eyebrow">{t("nav.group")}</div>
                    <nav className="nav" aria-label={t("nav.label")}>
                        {NAV_ITEMS.map(({ key, Icon, view }) => {
                            const label = t(key);
                            return (
                                <button
                                    key={view}
                                    type="button"
                                    className="nav-btn"
                                    title={label}
                                    aria-current={activeView === view ? "page" : undefined}
                                    onClick={() => onViewChange(view)}
                                >
                                    <Icon className="icon" strokeWidth={1.8} aria-hidden="true" />
                                    <span className="sidebar-label">{label}</span>
                                </button>
                            );
                        })}
                    </nav>
                </div>

                <div className="sidebar-spacer" />

                <div className="sidebar-foot">
                    <button
                        type="button"
                        className="nav-btn"
                        onClick={onToggle}
                        aria-label={t(open ? "nav.collapse" : "nav.expand")}
                        aria-expanded={open}
                    >
                        {open
                            ? <ChevronsLeft className="icon" strokeWidth={1.8} aria-hidden="true" />
                            : <ChevronsRight className="icon" strokeWidth={1.8} aria-hidden="true" />}
                        <span className="sidebar-label">{t(open ? "nav.collapse" : "nav.expand")}</span>
                    </button>
                </div>
            </aside>
        </>
    );
}
