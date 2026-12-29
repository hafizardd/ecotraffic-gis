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

export default function MobileNav() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Drawer swipeDirection="left" open={open} onOpenChange={setOpen}>
      <DrawerTrigger
        edge="right"
        aria-label={t("nav.open")}
        className="grid w-12 shrink-0 place-items-center lg:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </DrawerTrigger>
      <DrawerContent surface="surface" square className="w-72!">
        <div className="flex h-12 shrink-0 items-stretch justify-between border-b pl-safe">
          <DrawerTitle inset="nav" className="self-center">
            EcoTraffic GIS
          </DrawerTitle>
          <DrawerClose
            edge="left"
            aria-label={t("nav.close")}
            className="grid w-12 place-items-center"
          >
            <X className="size-5" aria-hidden="true" />
          </DrawerClose>
        </div>
        <div className="pl-safe">
          <NavList onNavigate={() => setOpen(false)} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
