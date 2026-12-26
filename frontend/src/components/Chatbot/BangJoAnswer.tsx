"use client";

import type { CSSProperties } from "react";
import dynamic from "next/dynamic";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
import MarkdownText from "@/components/ui/MarkdownText";
import { useLanguage } from "@/context/LanguageContext";
import { formatTimeWib, stripInternalIds } from "@/i18n/format";
import type { BangJoMessage } from "@/types";
import { stripTextCharts } from "@/utils/bangjoConversations";
import BangJoLamps from "./BangJoLamps";
import BangJoSeen from "./BangJoSeen";
import CopyButton from "./CopyButton";

// Recharts is heavy and most answers have no chart.
const BangJoTrend = dynamic(() => import("./BangJoTrend"), { ssr: false });

/** What follows the text waits for its words (`.reveal-word`, 14ms each). */
function revealDelay(content: string): string {
  return `${Math.min(content.split(/\s+/).length, 120) * 14}ms`;
}

export default function BangJoAnswer({
  message,
  fresh,
  onRetry,
}: {
  /** Missing after a refresh mid-answer, or while another tab is waiting. */
  message: BangJoMessage | undefined;
  fresh: boolean;
  onRetry?: () => void;
}) {
  const { t, lang } = useLanguage();

  if (!message || message.stopped || message.error) {
    return (
      <article className="flex flex-col items-start gap-3">
        <Marker role={message?.error ? "alert" : undefined}>
          <BangJoLamps state="red" />
          <MarkerContent>
            {message?.error
              ? message.content
              : t(message ? "chat.stopped" : "chat.unanswered")}
          </MarkerContent>
        </Marker>
        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            {t("action.retry")}
          </Button>
        ) : null}
      </article>
    );
  }

  const { citations = [], seen, trendSeries } = message;
  // Here rather than on arrival, so saved conversations are cleaned too.
  const content = stripTextCharts(message.content);
  return (
    <article className="flex flex-col gap-4">
      <div>
        <span className="sr-only">{t("chat.assistant")}: </span>
        <MarkdownText reveal={fresh}>{content}</MarkdownText>
      </div>
      <div
        className={fresh ? "reveal-after flex flex-col gap-4" : "contents"}
        style={{ "--reveal-delay": revealDelay(content) } as CSSProperties}
      >
        {seen ? <BangJoSeen then={seen} /> : null}
        {trendSeries ? (
          <BangJoTrend series={trendSeries} until={message.timestamp} />
        ) : null}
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
        <div className="-ml-2 flex items-center text-xs text-muted-foreground tabular-nums">
          <CopyButton text={content} />
          {onRetry ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("chat.retry")}
              title={t("chat.retry")}
              onClick={onRetry}
            >
              <RotateCcw aria-hidden="true" />
            </Button>
          ) : null}
          <span className="px-2">
            {message.contextLabel ? `${message.contextLabel}, ` : null}
            <time dateTime={message.timestamp}>
              {formatTimeWib(message.timestamp, lang)} WIB
            </time>
          </span>
          {/* Only the newest answer can be retried, and only it keeps the light. */}
          {onRetry ? <BangJoLamps state="green" /> : null}
        </div>
      </div>
    </article>
  );
}
