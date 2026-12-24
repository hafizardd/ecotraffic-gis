"use client";

import { useEffect, useRef } from "react";
import { SquarePen, X } from "lucide-react";
import {
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useLanguage } from "@/context/LanguageContext";
import { type BangJoMessage } from "@/types";
import { SUGGESTED_QUESTION_KEYS } from "@/utils/bangjoSuggestedQuestions";
import BangJoComposer from "./BangJoComposer";
import BangJoMessageBubble from "./BangJoMessage";
import BangJoQuestions from "./BangJoQuestions";

const HEAD_CELL =
  "grid w-12 place-items-center border-l transition-colors duration-150 hover:bg-accent -outline-offset-2! [&_svg]:size-4";

export default function BangJoPanel({
  messages,
  isTyping,
  mobile,
  onSend,
  onClear,
}: {
  messages: BangJoMessage[];
  isTyping: boolean;
  mobile: boolean;
  onSend: (text: string) => void;
  onClear: () => void;
}) {
  const { t } = useLanguage();
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const started = messages.length > 0;

  // Keep the newest message in view.
  useEffect(() => {
    logRef.current?.scrollTo({
      top: logRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length, isTyping]);

  return (
    <DrawerContent
      // Focusing the field on a phone would cover the panel with the keyboard.
      initialFocus={mobile ? "content" : () => inputRef.current}
      surface="background"
      square
      safeTop
      className="w-full! sm:max-w-none! md:w-100!"
    >
      <div className="flex h-12 shrink-0 items-stretch border-b">
        <DrawerTitle inset="bar" className="flex-1 self-center">
          {t("chat.title")}
        </DrawerTitle>
        {started ? (
          <button
            type="button"
            className={HEAD_CELL}
            onClick={() => {
              onClear();
              inputRef.current?.focus();
            }}
            aria-label={t("chat.newChat")}
            title={t("chat.newChat")}
          >
            <SquarePen aria-hidden="true" />
          </button>
        ) : null}
        <DrawerClose
          edge="left"
          className="grid w-12 place-items-center"
          aria-label={t("chat.close")}
          title={t("chat.close")}
        >
          <X className="size-4" aria-hidden="true" />
        </DrawerClose>
      </div>
      <div
        ref={logRef}
        // With a mouse, dragging here selects text; on a phone it swipes.
        data-drawer-no-drag={mobile ? undefined : ""}
        className="flex flex-1 flex-col gap-6 overflow-y-auto wrap-anywhere overscroll-contain p-4"
      >
        {!started && (
          <div className="mt-auto flex flex-col gap-6">
            <div>
              <h2 className="text-2xl">{t("chat.welcomeTitle")}</h2>
              <p className="mt-2 text-muted-foreground">
                {t("chat.welcomeBody")}
              </p>
            </div>
            <BangJoQuestions
              label={t("chat.suggested")}
              questionKeys={SUGGESTED_QUESTION_KEYS}
              onSelect={onSend}
            />
          </div>
        )}
        {started ? (
          <div
            role="log"
            aria-label={t("chat.logAria")}
            className="flex flex-col gap-6"
          >
            {messages.map((message) => (
              <BangJoMessageBubble
                key={message.id}
                message={message}
                onRetry={isTyping ? undefined : onSend}
              />
            ))}
            {isTyping ? (
              <p role="status" className="animate-pulse text-muted-foreground">
                {t("chat.typing")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <BangJoComposer inputRef={inputRef} disabled={isTyping} onSend={onSend} />
    </DrawerContent>
  );
}
