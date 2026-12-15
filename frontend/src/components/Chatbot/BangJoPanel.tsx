"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, SquarePen, X } from "lucide-react";
import { BangJoMessage } from "@/types";
import { useLanguage } from "@/context/LanguageContext";
import BangJoMessageBubble from "./BangJoMessage";
import BangJoComposer, { type BangJoComposerHandle } from "./BangJoComposer";
import BangJoAvatar from "./BangJoAvatar";
import BrandLogo from "@/components/ui/BrandLogo";
import BangJoQuickQuestions from "./BangJoQuickQuestions";
import BangJoSuggestedQuestions from "./BangJoSuggestedQuestions";

interface BangJoPanelProps {
    open: boolean;
    messages: BangJoMessage[];
    isTyping: boolean;
    minimized: boolean;
    onSend: (text: string) => void;
    onClear: () => void;
    onMinimize: () => void;
    onClose: () => void;
}

export default function BangJoPanel({ open, messages, isTyping, minimized, onSend, onClear, onMinimize, onClose }: BangJoPanelProps) {
    const { t } = useLanguage();
    const panelRef = useRef<HTMLElement>(null);
    const logRef = useRef<HTMLDivElement>(null);
    const composerRef = useRef<BangJoComposerHandle>(null);
    const [mobile, setMobile] = useState(false);
    const started = messages.length > 0;

    useEffect(() => {
        const query = window.matchMedia("(max-width: 760px)");
        const update = () => setMobile(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);

    // Typing is the main action: focus the composer when the panel opens.
    useEffect(() => {
        if (!open || minimized) return;
        const frame = window.requestAnimationFrame(() => composerRef.current?.focus());
        return () => window.cancelAnimationFrame(frame);
    }, [open, minimized]);

    // Keep the newest message in view.
    useEffect(() => {
        const log = logRef.current;
        if (!log || !open || minimized) return;
        const frame = window.requestAnimationFrame(() => log.scrollTo({ top: log.scrollHeight, behavior: "smooth" }));
        return () => window.cancelAnimationFrame(frame);
    }, [messages.length, isTyping, open, minimized]);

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
                    <span className="chat-logo" aria-hidden="true"><BrandLogo size={30} /></span>
                    <div className="chat-title">
                        <strong id="chat-title">{t("chat.title")}</strong>
                        <span>{t("chat.sub")}</span>
                    </div>
                    <div className="chat-head-actions">
                        {started && !minimized && (
                            <button
                                type="button"
                                className="icon-btn chat-close"
                                onClick={() => { onClear(); composerRef.current?.focus(); }}
                                aria-label={t("chat.newChat")}
                                title={t("chat.newChat")}
                            >
                                <SquarePen size={16} aria-hidden="true" />
                            </button>
                        )}
                        <button
                            type="button"
                            className="icon-btn chat-close"
                            onClick={onMinimize}
                            aria-label={minimized ? t("chat.restore") : t("chat.minimize")}
                            aria-expanded={!minimized}
                        >
                            <Minus size={16} aria-hidden="true" />
                        </button>
                        <button type="button" className="icon-btn chat-close" onClick={onClose} aria-label={t("chat.close")}>
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                {!minimized && (
                    <>
                        <div className="chat-context" id="chat-context">{t("chat.context")}</div>
                        <div ref={logRef} className="chat-log" role="log" aria-live="polite" aria-label={t("chat.logAria")}>
                            {!started && (
                                <div className="chat-welcome">
                                    <BangJoAvatar size="lg" />
                                    <strong>{t("chat.welcomeTitle")}</strong>
                                    <p>{t("chat.welcomeBody")}</p>
                                </div>
                            )}
                            {!started && <BangJoSuggestedQuestions onSelect={onSend} />}
                            {messages.map((message) => <BangJoMessageBubble key={message.id} message={message} onRetry={isTyping ? undefined : onSend} />)}
                            {isTyping && (
                                <div className="msg msg--assistant msg--typing" role="status" aria-label={t("chat.typing")}>
                                    <BangJoAvatar size="sm" />
                                    <div className="typing-dots"><i /><i /><i /></div>
                                </div>
                            )}
                        </div>
                        {started && <BangJoQuickQuestions onSelect={onSend} disabled={isTyping} />}
                        <BangJoComposer ref={composerRef} disabled={isTyping} onSend={onSend} />
                    </>
                )}
            </aside>
        </>
    );
}
