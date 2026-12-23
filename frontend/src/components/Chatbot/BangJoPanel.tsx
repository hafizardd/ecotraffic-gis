"use client";

import { useEffect, useRef } from "react";
import { cn } from "cn";
import { ChevronUp, Minus, SquarePen, X } from "lucide-react";
import {
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useLanguage } from "@/context/LanguageContext";
import { type BangJoMessage } from "@/types";
import {
  QUICK_QUESTION_KEYS,
  SUGGESTED_QUESTION_KEYS,
} from "@/utils/bangjoSuggestedQuestions";
import BangJoComposer from "./BangJoComposer";
import BangJoMessageBubble from "./BangJoMessage";
import BangJoQuestions from "./BangJoQuestions";

const HEAD_CELL =
  "grid w-12 place-items-center border-l transition-colors duration-150 hover:bg-accent -outline-offset-2! [&_svg]:size-4";

export default function BangJoPanel({
  messages,
  isTyping,
  minimized,
  mobile,
  onSend,
  onClear,
  onMinimize,
}: {
  messages: BangJoMessage[];
  isTyping: boolean;
  minimized: boolean;
  mobile: boolean;
  onSend: (text: string) => void;
  onClear: () => void;
  onMinimize: () => void;
}) {
  const { t } = useLanguage();
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const started = messages.length > 0;

  // Keep the newest message in view.
  useEffect(() => {
    if (minimized) {
      return;
    }
    logRef.current?.scrollTo({
      top: logRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length, isTyping, minimized]);

  return (
    <DrawerContent
      // Focusing the field on a phone would cover the panel with the keyboard.
      initialFocus={mobile ? "content" : () => inputRef.current}
      surface="background"
      square
      safeTop
      borderedTop={minimized}
      className={cn(
        "sm:max-w-none!",
        minimized ? "h-12! w-72! self-end" : "w-full! md:w-100!",
      )}
    >
      <div
        className={cn(
          "flex h-12 shrink-0 items-stretch",
          !minimized && "border-b",
        )}
      >
        <DrawerTitle inset="bar" className="flex-1 self-center">
          {t("chat.title")}
        </DrawerTitle>
        {started && !minimized ? (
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
        <button
          type="button"
          className={HEAD_CELL}
          onClick={onMinimize}
          aria-label={t(minimized ? "chat.restore" : "chat.minimize")}
          title={t(minimized ? "chat.restore" : "chat.minimize")}
          aria-expanded={!minimized}
        >
          {minimized ? (
            <ChevronUp aria-hidden="true" />
          ) : (
            <Minus aria-hidden="true" />
          )}
        </button>
        <DrawerClose
          edge="left"
          className="grid w-12 place-items-center"
          aria-label={t("chat.close")}
          title={t("chat.close")}
        >
          <X className="size-4" aria-hidden="true" />
        </DrawerClose>
      </div>
      {!minimized && (
        <>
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
                  <p
                    role="status"
                    className="animate-pulse text-muted-foreground"
                  >
                    {t("chat.typing")}
                  </p>
                ) : null}
              </div>
            ) : null}
            {started && !isTyping ? (
              <BangJoQuestions
                label={t("chat.quick")}
                questionKeys={QUICK_QUESTION_KEYS}
                onSelect={onSend}
              />
            ) : null}
          </div>
          <BangJoComposer
            inputRef={inputRef}
            disabled={isTyping}
            onSend={onSend}
          />
        </>
      )}
    </DrawerContent>
  );
}
