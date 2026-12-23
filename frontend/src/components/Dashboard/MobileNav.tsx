"use client";

import { useState } from "react";
import { Menu, X } from "lucide-react";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { useLanguage } from "@/context/LanguageContext";
import NavList from "./NavList";
import type { ActiveView } from "./navigation";

export default function MobileNav({
  activeView,
  onViewChange,
}: {
  activeView: ActiveView;
  onViewChange: (view: ActiveView) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Drawer swipeDirection="left" open={open} onOpenChange={setOpen}>
      <DrawerTrigger
        aria-label={t("nav.open")}
        className="grid w-12 shrink-0 place-items-center border-r transition-colors duration-150 hover:bg-accent lg:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </DrawerTrigger>
      <DrawerContent className="w-72! rounded-none! bg-surface">
        <div className="flex h-12 shrink-0 items-stretch justify-between border-b">
          <DrawerTitle className="self-center pl-5">EcoTraffic GIS</DrawerTitle>
          <DrawerClose
            aria-label={t("nav.close")}
            className="grid w-12 place-items-center border-l transition-colors duration-150 hover:bg-accent"
          >
            <X className="size-5" aria-hidden="true" />
          </DrawerClose>
        </div>
        <NavList
          activeView={activeView}
          onViewChange={(view) => {
            setOpen(false);
            onViewChange(view);
          }}
        />
      </DrawerContent>
    </Drawer>
  );
}
