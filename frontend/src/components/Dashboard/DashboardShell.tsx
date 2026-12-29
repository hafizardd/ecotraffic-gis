"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/context/LanguageContext";
import { Toaster } from "@/components/ui/toast";
import BangJoWidget from "@/components/Chatbot/BangJoWidget";
import { findNavItem } from "./navigation";
import Sidebar from "./Sidebar";
import TopHeader from "./TopHeader";

export default function DashboardShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [bangJoActivated, setBangJoActivated] = useState(false);
  const [bangJoOpen, setBangJoOpen] = useState(false);
  const [bangJoInstant, setBangJoInstant] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const previousPathRef = useRef(pathname);
  const title = t(findNavItem(pathname).labelKey);

  const openBangJo = () => {
    setBangJoInstant(false);
    setBangJoActivated(true);
    setBangJoOpen(true);
  };

  const handleBangJoOpenChange = (next: boolean) => {
    if (!next) {
      setBangJoInstant(false);
    }
    setBangJoOpen(next);
  };

  // Ctrl+K or Cmd+K opens and closes Bang Jo from any page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setBangJoActivated(true);
        setBangJoInstant(!bangJoOpen);
        setBangJoOpen(!bangJoOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bangJoOpen]);

  useEffect(() => {
    if (previousPathRef.current === pathname) {
      return;
    }
    previousPathRef.current = pathname;
    const frame = window.requestAnimationFrame(() => {
      mainRef.current?.scrollTo({ top: 0 });
      mainRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  return (
    <>
      <div className="flex h-dvh flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
        >
          {t("a11y.skip")}
        </a>
        <TopHeader
          sidebarOpen={sidebarOpen}
          onSidebarToggle={() => setSidebarOpen((value) => !value)}
          onBangJoOpen={openBangJo}
        />
        <span className="sr-only" role="status">
          {t("a11y.viewChanged", { view: title })}
        </span>
        <div className="relative flex min-h-0 flex-1 overflow-clip">
          <Sidebar open={sidebarOpen} />
          {/* Slides over the sidebar, which never moves, so its labels are
              wiped by this edge. */}
          <div
            data-open={sidebarOpen}
            className="absolute inset-0 flex min-w-0 bg-background lg:left-12 lg:-ml-px lg:border-l lg:transition-slide lg:duration-200 lg:ease-out lg:data-open:left-60"
          >
            <main
              ref={mainRef}
              id="main-content"
              tabIndex={-1}
              aria-label={title}
              className="@container min-w-0 flex-1 overflow-y-auto overscroll-contain px-safe pb-safe outline-none"
            >
              {children}
            </main>
            <BangJoWidget
              activated={bangJoActivated}
              open={bangJoOpen}
              instantOpen={bangJoInstant}
              onOpenChange={handleBangJoOpenChange}
              onInstantOpenDone={() => setBangJoInstant(false)}
            />
          </div>
        </div>
      </div>
      <Toaster closeLabel={t("toast.close")} />
    </>
  );
}
