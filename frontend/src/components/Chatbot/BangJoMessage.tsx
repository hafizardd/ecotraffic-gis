"use client";

import { memo, useState } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import MarkdownText from "@/components/ui/MarkdownText";
import { useLanguage } from "@/context/LanguageContext";
import { formatTimeWib, stripInternalIds } from "@/i18n/format";
import { type BangJoMessage } from "@/types";

function BangJoMessageBubble({
  message,
  onRetry,
}: {
  message: BangJoMessage;
  onRetry?: (question: string) => void;
}) {
  const { t, lang } = useLanguage();
  const [copied, setCopied] = useState(false);
  const time = formatTimeWib(message.timestamp, lang);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  };

  if (message.role === "user") {
    return (
      <article className="max-w-5/6 self-end rounded-xl bg-secondary px-4 py-2.5 whitespace-pre-wrap">
        <span className="sr-only">{t("chat.you")}: </span>
        {message.content}
      </article>
    );
  }

  const { retryOf, citations = [] } = message;
  return (
    <article className="flex flex-col gap-2">
      <span className="sr-only">{t("chat.assistant")}: </span>
      <MarkdownText tone={message.error ? "destructive" : "default"}>
        {message.content}
      </MarkdownText>
      {citations.length > 0 && (
        <details className="text-caption text-muted-foreground">
          <summary>{t("chat.citations", { n: citations.length })}</summary>
          <ul className="mt-1 list-disc pl-5">
            {citations.map((citation) => (
              <li key={`${citation.label}-${citation.source ?? ""}`}>
                {stripInternalIds(citation.label)}
                {citation.source
                  ? `, ${stripInternalIds(citation.source)}`
                  : null}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
        {message.error && retryOf && onRetry ? (
          <Button variant="outline" size="sm" onClick={() => onRetry(retryOf)}>
            <RotateCcw aria-hidden="true" />
            {t("action.retry")}
          </Button>
        ) : (
          !message.error && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="-ml-2"
              aria-label={t(copied ? "chat.copied" : "chat.copy")}
              title={t(copied ? "chat.copied" : "chat.copy")}
              onClick={() => void copy()}
            >
              {copied ? (
                <Check aria-hidden="true" />
              ) : (
                <Copy aria-hidden="true" />
              )}
            </Button>
          )
        )}
        {message.contextLabel && !message.error ? (
          <span>{message.contextLabel}</span>
        ) : null}
        {time ? <time dateTime={message.timestamp}>{time} WIB</time> : null}
      </div>
    </article>
  );
}

// Messages are immutable once appended; skip re-rendering old markdown on every keystroke.
export default memo(BangJoMessageBubble);
