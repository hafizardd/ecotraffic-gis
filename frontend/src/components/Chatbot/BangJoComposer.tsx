"use client";

import { useState, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/context/LanguageContext";

// Matches the backend guardrail (MAX_QUERY_CHARS).
const MAX_QUESTION_CHARS = 500;

export default function BangJoComposer({
  disabled,
  onSend,
  inputRef,
}: {
  disabled: boolean;
  onSend: (text: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useLanguage();
  const [value, setValue] = useState("");
  const canSend = !disabled && value.trim().length > 0;
  const remaining = MAX_QUESTION_CHARS - value.length;

  const submit = () => {
    if (!canSend) return;
    onSend(value.trim());
    setValue("");
  };

  return (
    <form
      className="border-t p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="relative">
        <Textarea
          ref={inputRef}
          rows={1}
          enterKeyHint="send"
          value={value}
          maxLength={MAX_QUESTION_CHARS}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.inputAria")}
          className="max-h-40 min-h-12 resize-none py-3 pr-12 pl-3"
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
        <Button
          type="submit"
          size="icon-sm"
          className="absolute right-2 bottom-2"
          disabled={!canSend}
          aria-label={t("chat.send")}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-2 flex justify-between text-xs text-muted-foreground">
        {t("chat.note")}
        {remaining <= 100 && <span className="tabular-nums">{remaining}</span>}
      </p>
    </form>
  );
}
