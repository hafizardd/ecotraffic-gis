"use client";

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import useBangJoChat from "@/hooks/useBangJoChat";
import BangJoPanel from "./BangJoPanel";

const DOCKED_KEY = "ecotraffic.bangjo.docked";
// Near-instant settle for keyboard-opened Bang Jo while clicks, closes and drags keep the default spring.
const INSTANT_PHYSICS = { response: 0.001, dampingRatio: 1 } as const;

function loadDocked(): boolean {
  try {
    return window.localStorage.getItem(DOCKED_KEY) === "true";
  } catch {
    return false;
  }
}

export default function BangJoDrawer({
  open,
  instantOpen,
  onOpenChange,
  onInstantOpenDone,
}: {
  open: boolean;
  instantOpen: boolean;
  onOpenChange: (next: boolean) => void;
  onInstantOpenDone: () => void;
}) {
  const [mobile, setMobile] = useState(false);
  const [docked, setDocked] = useState(loadDocked);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const chat = useBangJoChat();
  const modal = mobile || !docked;
  const narrow = mobile || docked;

  // This component outlives the popup, so closing has to reset what should not
  // still be there on the next open.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setHistoryOpen(false);
      chat.settleReveal();
    }
  }

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const changeDocked = (next: boolean) => {
    setDocked(next);
    // The list sits beside a wide chat but over a narrow one.
    setHistoryOpen(false);
    try {
      window.localStorage.setItem(DOCKED_KEY, String(next));
    } catch {
      /* storage blocked: the choice lasts until the page closes */
    }
  };

  return (
    <Drawer
      swipeDirection="right"
      open={open}
      physics={instantOpen ? INSTANT_PHYSICS : undefined}
      onOpenChange={(next, details) => {
        // Escape first closes a list that covers the chat, then the chat.
        if (!next && narrow && historyOpen) {
          details.cancel();
          setHistoryOpen(false);
          return;
        }
        onOpenChange(next);
      }}
      onOpenChangeComplete={(settledOpen) => {
        if (settledOpen && instantOpen) {
          onInstantOpenDone();
        }
      }}
      modal={modal}
      closeOnOutsidePress={modal}
    >
      <BangJoPanel
        chat={chat}
        mobile={mobile}
        docked={docked}
        onDockedChange={changeDocked}
        historyOpen={historyOpen}
        onHistoryOpenChange={setHistoryOpen}
      />
    </Drawer>
  );
}
