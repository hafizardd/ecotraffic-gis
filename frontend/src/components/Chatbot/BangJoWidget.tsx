"use client";

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import useBangJoChat from "@/hooks/useBangJoChat";
import {
  subscribeBangJoOpen,
  subscribeBangJoQuestion,
} from "@/utils/selectionStore";
import BangJoPanel from "./BangJoPanel";

export default function BangJoWidget() {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [mobile, setMobile] = useState(false);
  const { messages, isTyping, sendMessage, clearChat } = useBangJoChat();

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(
    () =>
      subscribeBangJoOpen(() => {
        setOpen(true);
        setMinimized(false);
      }),
    [],
  );

  useEffect(
    () =>
      subscribeBangJoQuestion((question) => {
        setOpen(true);
        setMinimized(false);
        void sendMessage(question);
      }),
    [sendMessage],
  );

  const blocking = mobile && !minimized;
  return (
    <Drawer
      swipeDirection="right"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setMinimized(false);
        }
      }}
      modal={blocking}
      closeOnOutsidePress={blocking}
    >
      <BangJoPanel
        messages={messages}
        isTyping={isTyping}
        minimized={minimized}
        mobile={mobile}
        onSend={sendMessage}
        onClear={clearChat}
        onMinimize={() => setMinimized((value) => !value)}
      />
    </Drawer>
  );
}
