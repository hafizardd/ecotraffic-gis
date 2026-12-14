"use client";

import { BangJoMessage } from "@/types";
import { useLanguage } from "@/context/LanguageContext";
import { stripInternalIds } from "@/i18n/format";
import MarkdownText from "@/components/ui/MarkdownText";

export default function BangJoMessageBubble({ message }: { message: BangJoMessage }) {
    const { t } = useLanguage();
    const isUser = message.role === "user";
    return (
        <article className={`msg msg--${isUser ? "user" : "assistant"}`}>
            <div className="msg-who">
                {!isUser && (
                    <svg className="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3a9 9 0 1 1-8.3 5.5" />
                        <path d="M12 21a5.5 5.5 0 1 1 4.7-7.4" />
                        <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
                    </svg>
                )}
                {isUser ? t("chat.you") : t("chat.assistant")}
            </div>
            <div className="msg-bubble">
                {isUser ? message.content : <MarkdownText>{message.content}</MarkdownText>}
            </div>
            {!isUser && message.citations && message.citations.length > 0 && (
                <details className="msg-citations">
                    <summary>{t("chat.citations", { n: message.citations.length })}</summary>
                    <ul>
                        {message.citations.map((citation, index) => (
                            <li key={`${citation.label}-${index}`}>{stripInternalIds(citation.label)}{citation.source ? ` · ${stripInternalIds(citation.source)}` : ""}</li>
                        ))}
                    </ul>
                </details>
            )}
            {!isUser && message.contextLabel && (
                <small className="msg-source">{t("chat.contextLine", { label: message.contextLabel })}</small>
            )}
        </article>
    );
}
