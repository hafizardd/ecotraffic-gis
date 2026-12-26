"use client";

import { type RefObject } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MAX_QUESTION_CHARS } from "@/constants/bangjo";
import { useLanguage } from "@/context/LanguageContext";

export default function BangJoComposer({
  value,
  onValueChange,
  pending,
  started,
  onSend,
  onStop,
  inputRef,
}: {
  value: string;
  onValueChange: (value: string) => void;
  pending: boolean;
  started: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useLanguage();
  const canSend = !pending && value.trim().length > 0;
  const remaining = MAX_QUESTION_CHARS - value.length;

  const submit = () => {
    if (!canSend) {
      return;
    }
    onSend(value);
    onValueChange("");
  };

  return (
    <form
      className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-safe-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {/* A label, so a click anywhere on the card lands in the field. */}
      <label className="flex flex-col gap-3 rounded-chat border border-border-strong bg-popover p-4 pb-3 shadow-md transition-colors duration-150 focus-within:border-muted-foreground">
        <Textarea
          ref={inputRef}
          rows={1}
          enterKeyHint="send"
          value={value}
          maxLength={MAX_QUESTION_CHARS}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.inputAria")}
          variant="composer"
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <span className="flex items-center justify-end gap-3">
          {remaining <= 100 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {remaining}
            </span>
          )}
          <Button
            type={pending ? "button" : "submit"}
            size="icon-sm"
            disabled={!pending && !canSend}
            aria-label={t(pending ? "chat.stop" : "chat.send")}
            title={t(pending ? "chat.stop" : "chat.send")}
            onClick={pending ? onStop : undefined}
          >
            {pending ? (
              <Square className="size-3 fill-current" aria-hidden="true" />
            ) : (
              <ArrowUp aria-hidden="true" />
            )}
          </Button>
        </span>
      </label>
      {started ? (
        <p className="pt-2 text-center text-xs text-muted-foreground">
          {t("chat.disclaimer")}
        </p>
      ) : null}
    </form>
  );
}
