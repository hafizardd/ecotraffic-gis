"use client";

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import useBangJoChat from "@/hooks/useBangJoChat";
import BangJoPanel from "./BangJoPanel";

export default function BangJoDrawer({
  open,
  minimized,
  pendingQuestion,
  onOpenChange,
  onMinimize,
  onQuestionHandled,
}: {
  open: boolean;
  minimized: boolean;
  pendingQuestion: string | null;
  onOpenChange: (next: boolean) => void;
  onMinimize: () => void;
  onQuestionHandled: () => void;
}) {
  const [mobile, setMobile] = useState(false);
  const { messages, isTyping, sendMessage, clearChat } = useBangJoChat();

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!pendingQuestion) {
      return;
    }
    sendMessage(pendingQuestion);
    onQuestionHandled();
  }, [pendingQuestion, sendMessage, onQuestionHandled]);

  const blocking = mobile && !minimized;
  return (
    <Drawer
      swipeDirection="right"
      open={open}
      onOpenChange={onOpenChange}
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
        onMinimize={onMinimize}
      />
    </Drawer>
  );
}
