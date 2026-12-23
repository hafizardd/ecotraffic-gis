"use client";

import { memo, useState } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { BangJoMessage } from "@/types";
import { useLanguage } from "@/context/LanguageContext";
import { formatTimeWib, stripInternalIds } from "@/i18n/format";
import MarkdownText from "@/components/ui/MarkdownText";
import BangJoAvatar from "./BangJoAvatar";

function BangJoMessageBubble({
  message,
  onRetry,
}: {
  message: BangJoMessage;
  onRetry?: (question: string) => void;
}) {
  const { t, lang } = useLanguage();
  const [copied, setCopied] = useState(false);
  const isUser = message.role === "user";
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

  return (
    <article
      className={`msg msg--${isUser ? "user" : "assistant"}`}
      data-error={message.error || undefined}
    >
      {!isUser && <BangJoAvatar size="sm" />}
      <div className="msg-body">
        <div className="msg-who">
          <span>{isUser ? t("chat.you") : t("chat.assistant")}</span>
          {time && <time dateTime={message.timestamp}>{time}</time>}
        </div>
        <div className="msg-bubble">
          {isUser ? (
            message.content
          ) : (
            <MarkdownText>{message.content}</MarkdownText>
          )}
        </div>
        {!isUser && message.citations && message.citations.length > 0 && (
          <details className="msg-citations">
            <summary>
              {t("chat.citations", { n: message.citations.length })}
            </summary>
            <ul>
              {message.citations.map((citation, index) => (
                <li key={`${citation.label}-${index}`}>
                  {stripInternalIds(citation.label)}
                  {citation.source
                    ? ` · ${stripInternalIds(citation.source)}`
                    : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!isUser && (
          <div className="msg-actions">
            {message.contextLabel && !message.error && (
              <small className="msg-source">
                {t("chat.contextLine", { label: message.contextLabel })}
              </small>
            )}
            {message.error && message.retryOf && onRetry ? (
              <button
                type="button"
                className="msg-action"
                onClick={() => onRetry(message.retryOf!)}
              >
                <RotateCcw aria-hidden="true" />
                {t("chat.retry")}
              </button>
            ) : (
              !message.error && (
                <button
                  type="button"
                  className="msg-action"
                  onClick={copy}
                  aria-label={copied ? t("chat.copied") : t("chat.copy")}
                >
                  {copied ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <Copy aria-hidden="true" />
                  )}
                  <span>{copied ? t("chat.copied") : t("chat.copy")}</span>
                </button>
              )
            )}
          </div>
        )}
      </div>
    </article>
  );
}

// Messages are immutable once appended; skip re-rendering old markdown on every keystroke.
export default memo(BangJoMessageBubble);
