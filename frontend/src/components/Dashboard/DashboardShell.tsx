"use client";

import { useCallback, useRef, useState } from "react";
import Sidebar from "./Sidebar";
import TopHeader from "./TopHeader";
import EmisiTrenPage from "../Pages/EmisiTrenPage";
import KendaraanPage from "../Pages/KendaraanPage";
import RiwayatPage from "../Pages/RiwayatPage";
import LiveMonitorPage from "../Live/LiveMonitorPage";
import { EmissionAnalyticsProvider } from "@/context/EmissionAnalyticsContext";
import BangJoWidget from "../Chatbot/BangJoWidget";
import { useLanguage } from "@/context/LanguageContext";

export type ActiveView = "live" | "emisi" | "kendaraan" | "riwayat";

const VIEW_COPY: Record<ActiveView, { eyebrow: string; title: string }> = {
    live: { eyebrow: "view.live.eyebrow", title: "view.live.title" },
    emisi: { eyebrow: "view.emisi.eyebrow", title: "view.emisi.title" },
    kendaraan: { eyebrow: "view.kendaraan.eyebrow", title: "view.kendaraan.title" },
    riwayat: { eyebrow: "view.riwayat.eyebrow", title: "view.riwayat.title" },
};

export default function DashboardShell() {
    const { t } = useLanguage();
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const [activeView, setActiveView] = useState<ActiveView>("live");
    const mainRef = useRef<HTMLElement>(null);
    const current = VIEW_COPY[activeView];
    const section = t(current.eyebrow);
    const title = t(current.title);
    const analyticsPage = {
        emisi: <EmisiTrenPage />,
        kendaraan: <KendaraanPage />,
        riwayat: <RiwayatPage />,
    }[activeView as Exclude<ActiveView, "live">];

    const changeView = useCallback((view: ActiveView) => {
        setActiveView(view);
        setMobileNavOpen(false);
        window.requestAnimationFrame(() => mainRef.current?.focus());
    }, []);

    return (
        <EmissionAnalyticsProvider>
            <div className="app">
                <a href="#main-content" className="skip">{t("a11y.skip")}</a>
                <Sidebar
                    open={sidebarOpen}
                    mobileOpen={mobileNavOpen}
                    onToggle={() => setSidebarOpen((value) => !value)}
                    onMobileClose={() => setMobileNavOpen(false)}
                    activeView={activeView}
                    onViewChange={changeView}
                />
                <div className="main">
                    <TopHeader onMenuClick={() => setMobileNavOpen(true)} menuOpen={mobileNavOpen} section={section} title={title} />
                    <span className="sr-only" role="status" aria-live="polite">{t("a11y.viewChanged", { view: title })}</span>
                    <main ref={mainRef} id="main-content" tabIndex={-1} aria-label={title} className="content">
                        {activeView === "live" ? <LiveMonitorPage /> : analyticsPage}
                    </main>
                </div>
                <BangJoWidget />
            </div>
        </EmissionAnalyticsProvider>
    );
}
