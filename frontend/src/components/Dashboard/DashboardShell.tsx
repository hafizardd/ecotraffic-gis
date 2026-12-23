"use client";

import { useCallback, useRef, useState } from "react";
import { EmissionAnalyticsProvider } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import { Toaster } from "@/components/ui/toast";
import BangJoWidget from "@/components/Chatbot/BangJoWidget";
import LiveMonitorPage from "@/components/Live/LiveMonitorPage";
import EmisiTrenPage from "@/components/Pages/EmisiTrenPage";
import KendaraanPage from "@/components/Pages/KendaraanPage";
import RiwayatPage from "@/components/Pages/RiwayatPage";
import Sidebar from "./Sidebar";
import TopHeader from "./TopHeader";
import type { ActiveView } from "./navigation";

const PAGES = {
  live: LiveMonitorPage,
  emisi: EmisiTrenPage,
  kendaraan: KendaraanPage,
  riwayat: RiwayatPage,
};

export default function DashboardShell() {
  const { t } = useLanguage();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeView, setActiveView] = useState<ActiveView>("live");
  const mainRef = useRef<HTMLElement>(null);
  const title = t(`nav.${activeView}`);
  const Page = PAGES[activeView];

  const changeView = useCallback((view: ActiveView) => {
    setActiveView(view);
    window.requestAnimationFrame(() => {
      mainRef.current?.scrollTo({ top: 0 });
      mainRef.current?.focus();
    });
  }, []);

  return (
    <EmissionAnalyticsProvider>
      <div className="flex h-dvh flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
        >
          {t("a11y.skip")}
        </a>
        <TopHeader
          activeView={activeView}
          onViewChange={changeView}
          sidebarOpen={sidebarOpen}
          onSidebarToggle={() => setSidebarOpen((value) => !value)}
        />
        <span className="sr-only" role="status">
          {t("a11y.viewChanged", { view: title })}
        </span>
        <div className="relative flex min-h-0 flex-1 overflow-clip">
          <Sidebar
            open={sidebarOpen}
            activeView={activeView}
            onViewChange={changeView}
          />
          {/* The left edge travels while the right edge stays anchored. */}
          <div
            data-sidebar-open={sidebarOpen}
            className="flex min-w-0 flex-1 bg-background lg:absolute lg:inset-y-0 lg:right-0 lg:-left-px lg:border-l lg:transition-left lg:duration-200 lg:ease-out lg:data-[sidebar-open=true]:left-60"
          >
            <main
              ref={mainRef}
              id="main-content"
              tabIndex={-1}
              aria-label={title}
              className="@container min-w-0 flex-1 overflow-y-auto overscroll-contain outline-none"
            >
              <Page />
            </main>
            <BangJoWidget />
          </div>
        </div>
      </div>
      <Toaster />
    </EmissionAnalyticsProvider>
  );
}
