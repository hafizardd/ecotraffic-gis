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
  const mainRef = useRef<HTMLElement>(null);
  const previousPathRef = useRef(pathname);
  const title = t(findNavItem(pathname).labelKey);

  const openBangJo = () => {
    setBangJoActivated(true);
    setBangJoOpen(true);
  };

  // Ctrl+K or Cmd+K opens and closes Bang Jo from any page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setBangJoActivated(true);
        setBangJoOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
              {children}
            </main>
            <BangJoWidget
              activated={bangJoActivated}
              open={bangJoOpen}
              onOpenChange={setBangJoOpen}
            />
          </div>
        </div>
      </div>
      <Toaster />
    </>
  );
}
