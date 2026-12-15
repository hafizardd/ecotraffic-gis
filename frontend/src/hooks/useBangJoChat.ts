import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import { stripInternalIds } from "@/i18n/format";
import { fetchBangJoReply } from "@/services/api";
import { getSelection } from "@/utils/selectionStore";
import { BangJoMessage } from "@/types";

const STORAGE_KEY = "ecotraffic.bangjo.messages";
const MAX_STORED = 40;
// The backend keeps up to 10 turns and trims further to its token budget.
const HISTORY_TURNS = 6;
const REQUEST_TIMEOUT_MS = 45000;

function newId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function loadStored(): BangJoMessage[] {
    try {
        const raw = window.sessionStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((m) => m && typeof m.content === "string") : [];
    } catch {
        return [];
    }
}

export default function useBangJoChat() {
    const { lang, t } = useLanguage();
    const [messages, setMessages] = useState<BangJoMessage[]>([]);
    const [isTyping, setIsTyping] = useState(false);
    const messagesRef = useRef<BangJoMessage[]>([]);
    const busyRef = useRef(false);
    const abortRef = useRef<AbortController | null>(null);
    const restoredRef = useRef(false);
    const langRef = useRef(lang);
    const tRef = useRef(t);
    langRef.current = lang;
    tRef.current = t;
    messagesRef.current = messages;

    // Restore the conversation for this tab after hydration (sessionStorage is client-only).
    useEffect(() => {
        const stored = loadStored();
        restoredRef.current = true;
        if (stored.length) queueMicrotask(() => setMessages(stored));
    }, []);

    useEffect(() => {
        if (!restoredRef.current) return;
        try {
            window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED)));
        } catch { /* storage full or blocked: the chat still works in memory */ }
    }, [messages]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const sendMessage = useCallback(async (text: string) => {
        const content = text.trim();
        if (!content || busyRef.current) return;
        busyRef.current = true;
        const translate = tRef.current;
        // Failed turns are UI-only; never send them back to the model as context.
        const history = messagesRef.current
            .filter((message) => !message.error)
            .slice(-HISTORY_TURNS)
            .map((message) => ({ role: message.role, content: message.content }));
        setMessages((prev) => [
            ...prev.filter((message) => !(message.error && message.retryOf === content)),
            { id: newId(), role: "user", content, timestamp: new Date().toISOString() },
        ]);
        setIsTyping(true);
        const controller = new AbortController();
        abortRef.current = controller;
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            const selection = getSelection();
            const reply = await fetchBangJoReply(content, { road_segment_id: selection.segmentId ?? null }, history, langRef.current, controller.signal);
            let answer: string;
            if (reply.blocked) answer = reply.message ?? translate("chat.error.blocked");
            else if (reply.answer?.content) answer = stripInternalIds(reply.answer.content);
            else if (reply.detail) answer = stripInternalIds(reply.detail);
            else answer = translate("chat.error.noScope");
            const contextLabel = reply.context_label ? stripInternalIds(reply.context_label) : "";
            setMessages((prev) => [...prev, {
                id: newId(), role: "assistant", content: answer,
                citations: reply.answer?.citations,
                contextLabel: contextLabel || undefined,
                timestamp: new Date().toISOString(),
            }]);
        } catch (error) {
            const aborted = controller.signal.aborted;
            if (aborted && abortRef.current !== controller) return; // chat was cleared
            setMessages((prev) => [...prev, {
                id: newId(), role: "assistant", error: true, retryOf: content,
                content: aborted
                    ? translate("chat.error.timeout")
                    : error instanceof Error
                        ? translate("chat.error.request", { detail: error.message })
                        : translate("chat.error.unavailable"),
                timestamp: new Date().toISOString(),
            }]);
        } finally {
            clearTimeout(timeout);
            if (abortRef.current === controller) {
                abortRef.current = null;
                busyRef.current = false;
                setIsTyping(false);
            }
        }
    }, []);

    const clearChat = useCallback(() => {
        const pending = abortRef.current;
        abortRef.current = null;
        pending?.abort();
        busyRef.current = false;
        setIsTyping(false);
        setMessages([]);
    }, []);

    return { messages, isTyping, sendMessage, clearChat };
}
