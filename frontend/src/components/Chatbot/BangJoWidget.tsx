"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  subscribeBangJoOpen,
  subscribeBangJoQuestion,
} from "@/utils/selectionStore";

const BangJoDrawer = dynamic(() => import("./BangJoDrawer"), { ssr: false });

export default function BangJoWidget() {
  const [activated, setActivated] = useState(false);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeBangJoOpen(() => {
        setActivated(true);
        setOpen(true);
        setMinimized(false);
      }),
    [],
  );

  useEffect(
    () =>
      subscribeBangJoQuestion((question) => {
        setActivated(true);
        setOpen(true);
        setMinimized(false);
        setPendingQuestion(question);
      }),
    [],
  );

  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      setMinimized(false);
    }
  }, []);

  const handleMinimize = useCallback(() => {
    setMinimized((value) => !value);
  }, []);

  const handleQuestionHandled = useCallback(() => {
    setPendingQuestion(null);
  }, []);

  if (!activated) {
    return null;
  }

  return (
    <BangJoDrawer
      open={open}
      minimized={minimized}
      pendingQuestion={pendingQuestion}
      onOpenChange={handleOpenChange}
      onMinimize={handleMinimize}
      onQuestionHandled={handleQuestionHandled}
    />
  );
}
