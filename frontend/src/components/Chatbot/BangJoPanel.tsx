"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, X } from "lucide-react";
import { BangJoMessage } from "@/types";
import { useLanguage } from "@/context/LanguageContext";
import BangJoMessageBubble from "./BangJoMessage";
import BangJoComposer from "./BangJoComposer";
import BangJoQuickQuestions from "./BangJoQuickQuestions";
import BangJoSuggestedQuestions from "./BangJoSuggestedQuestions";

interface BangJoPanelProps {
    open: boolean;
    messages: BangJoMessage[];
    isTyping: boolean;
    minimized: boolean;
    onSend: (text: string) => void;
    onMinimize: () => void;
    onClose: () => void;
}

export default function BangJoPanel({ open, messages, isTyping, minimized, onSend, onMinimize, onClose }: BangJoPanelProps) {
    const { t } = useLanguage();
    const panelRef = useRef<HTMLElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const [mobile, setMobile] = useState(false);
    const started = messages.length > 0;

    useEffect(() => {
        const query = window.matchMedia("(max-width: 760px)");
        const update = () => setMobile(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);

    useEffect(() => {
        if (!open || minimized) return;
        const frame = window.requestAnimationFrame(() => closeRef.current?.focus());
        return () => window.cancelAnimationFrame(frame);
    }, [open, minimized]);

    useEffect(() => {
        const node = panelRef.current;
        if (!node || !open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") { onClose(); return; }
            if (event.key !== "Tab" || minimized) return;
            const focusables = Array.from(node.querySelectorAll<HTMLElement>(
                'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ));
            if (!focusables.length) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [open, minimized, onClose]);

    return (
        <>
            {open && mobile && !minimized && (
                <button type="button" className="chat-backdrop" data-open="true" aria-label={t("chat.close")} onClick={onClose} />
            )}
            <aside
                ref={panelRef}
                id="bangjo-panel"
                className="chat-panel"
                data-open={open}
                data-minimized={minimized}
                role="dialog"
                aria-modal={open && mobile && !minimized}
                aria-hidden={!open}
                aria-labelledby="chat-title"
                aria-describedby={minimized ? undefined : "chat-context"}
                inert={!open ? true : undefined}
            >
                <div className="chat-head">
                    <svg className="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3a9 9 0 1 1-8.3 5.5" />
                        <path d="M12 21a5.5 5.5 0 1 1 4.7-7.4" />
                        <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
                    </svg>
                    <div className="chat-title">
                        <strong id="chat-title">{t("chat.title")}</strong>
                        <span>{t("chat.sub")}</span>
                    </div>
                    <div className="chat-head-actions">
                        <button
                            type="button"
                            className="icon-btn chat-close"
                            onClick={onMinimize}
                            aria-label={minimized ? t("chat.restore") : t("chat.minimize")}
                            aria-expanded={!minimized}
                        >
                            <Minus size={16} aria-hidden="true" />
                        </button>
                        <button ref={closeRef} type="button" className="icon-btn chat-close" onClick={onClose} aria-label={t("chat.close")}>
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                {!minimized && (
                    <>
                        <div className="chat-context" id="chat-context">{t("chat.context")}</div>
                        <div className="chat-log" role="log" aria-live="polite" aria-label={t("chat.logAria")}>
                            {!started && <BangJoSuggestedQuestions onSelect={onSend} />}
                            {messages.map((message) => <BangJoMessageBubble key={message.id} message={message} />)}
                            {isTyping && (
                                <div className="typing-dots" role="status" aria-label={t("chat.typing")}>
                                    <i /><i /><i />
                                </div>
                            )}
                        </div>
                        <BangJoQuickQuestions onSelect={onSend} />
                        <BangJoComposer disabled={isTyping} onSend={onSend} />
                    </>
                )}
            </aside>
        </>
    );
}
