"use client";

import { memo, useState } from "react";
import { Pencil } from "lucide-react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@/components/ui/message";
import { useMessageScroller } from "@/components/ui/message-scroller";
import { Textarea } from "@/components/ui/textarea";
import { MAX_QUESTION_CHARS } from "@/constants/bangjo";
import { useLanguage } from "@/context/LanguageContext";
import { formatTimeWib } from "@/i18n/format";
import type { BangJoMessage } from "@/types";
import CopyButton from "./CopyButton";

function BangJoQuestion({
  message,
  last,
  disabled,
  onEdit,
}: {
  message: BangJoMessage;
  last: boolean;
  disabled: boolean;
  onEdit: (text: string, replaceId: string) => void;
}) {
  const { t, lang } = useLanguage();
  const { scrollToMessage } = useMessageScroller();
  const [draft, setDraft] = useState<string | null>(null);
  // Hands focus back to the pencil after an edit is dropped.
  const [cancelled, setCancelled] = useState(false);
  const cancel = () => {
    setCancelled(true);
    setDraft(null);
  };

  if (draft !== null) {
    const canSend = !disabled && draft.trim().length > 0;
    const submit = () => {
      if (canSend) {
        onEdit(draft, message.id);
      }
    };
    return (
      <form
        className="mb-6 flex flex-col gap-3 rounded-chat bg-secondary p-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Textarea
          variant="composer"
          autoFocus
          enterKeyHint="send"
          onFocus={(event) =>
            event.target.setSelectionRange(draft.length, draft.length)
          }
          rows={1}
          value={draft}
          maxLength={MAX_QUESTION_CHARS}
          aria-label={t("chat.edit")}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // Cancel the edit, not the whole panel.
              event.preventDefault();
              cancel();
            }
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
        <div className="flex flex-wrap items-center justify-end gap-2">
          {last ? null : (
            <p className="flex-1 text-caption text-muted-foreground">
              {t("chat.editDrops")}
            </p>
          )}
          <Button variant="outline" size="sm" onClick={cancel}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={!canSend}>
            {t("chat.editSend")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <Message align="end">
      <MessageContent>
        <Bubble align="end">
          <BubbleContent className="whitespace-pre-wrap">
            <span className="sr-only">{t("chat.you")}: </span>
            {message.content}
          </BubbleContent>
        </Bubble>
        {/* Sits in the gap above the answer, so hiding it leaves no hole. */}
        <MessageFooter className="-mt-2 h-10">
          <time dateTime={message.timestamp} className="px-2">
            {formatTimeWib(message.timestamp, lang)} WIB
          </time>
          <Button
            variant="ghost"
            size="icon-sm"
            autoFocus={cancelled}
            disabled={disabled}
            aria-label={t("chat.edit")}
            title={t("chat.edit")}
            onClick={() => {
              // The form changes the height, which would send the view back to
              // the newest question.
              scrollToMessage(message.id, { align: "nearest" });
              setDraft(message.content);
            }}
          >
            <Pencil aria-hidden="true" />
          </Button>
          <CopyButton text={message.content} />
        </MessageFooter>
      </MessageContent>
    </Message>
  );
}

export default memo(BangJoQuestion);
