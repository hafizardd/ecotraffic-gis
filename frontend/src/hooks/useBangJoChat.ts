"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLanguage } from "@/context/LanguageContext";
import { stripInternalIds } from "@/i18n/format";
import { fetchBangJoReply } from "@/services/api";
import type { BangJoMessage } from "@/types";
import { getSelection } from "@/utils/selectionStore";

const STORAGE_KEY = "ecotraffic.bangjo.messages";
const MAX_STORED = 40;
// The backend keeps up to 10 turns and trims further to its token budget.
const HISTORY_TURNS = 6;
const REQUEST_TIMEOUT_MS = 45000;

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function isStoredMessage(value: unknown): value is BangJoMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "content" in value &&
    typeof value.content === "string"
  );
}

function loadStored(): BangJoMessage[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isStoredMessage) : [];
  } catch {
    return [];
  }
}

export default function useBangJoChat() {
  const { lang, t } = useLanguage();
  const [messages, setMessages] = useState<BangJoMessage[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);

  // Restore the conversation for this tab after hydration (sessionStorage is client-only).
  useEffect(() => {
    const stored = loadStored();
    restoredRef.current = true;
    if (stored.length) {
      queueMicrotask(() => setMessages(stored));
    }
  }, []);

  useEffect(() => {
    if (!restoredRef.current) {
      return;
    }
    try {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(messages.slice(-MAX_STORED)),
      );
    } catch {
      /* storage full or blocked: the chat still works in memory */
    }
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const mutation = useMutation({
    mutationFn: async ({
      content,
      history,
      controller,
    }: {
      content: string;
      history: { role: "user" | "assistant"; content: string }[];
      controller: AbortController;
    }) => {
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const selection = getSelection();
        return await fetchBangJoReply(
          content,
          { road_segment_id: selection.segmentId ?? null },
          history,
          lang,
          controller.signal,
        );
      } finally {
        clearTimeout(timeout);
      }
    },
    onSuccess: (reply, { controller }) => {
      if (abortRef.current !== controller) {
        return;
      }
      abortRef.current = null;
      let answer: string;
      if (reply.blocked) {
        answer = reply.message ?? t("chat.error.blocked");
      } else if (reply.answer?.content) {
        answer = stripInternalIds(reply.answer.content);
      } else if (reply.detail) {
        answer = stripInternalIds(reply.detail);
      } else {
        answer = t("chat.error.noScope");
      }
      const contextLabel = reply.context_label
        ? stripInternalIds(reply.context_label)
        : "";
      setMessages((prev) => [
        ...prev,
        {
          id: newId(),
          role: "assistant",
          content: answer,
          citations: reply.answer?.citations,
          contextLabel: contextLabel || undefined,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    onError: (error, { content, controller }) => {
      const aborted = controller.signal.aborted;
      if (aborted && abortRef.current !== controller) {
        return; // chat was cleared
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      let errorText: string;
      if (aborted) {
        errorText = t("chat.error.timeout");
      } else if (error instanceof Error) {
        errorText = t("chat.error.request", { detail: error.message });
      } else {
        errorText = t("chat.error.unavailable");
      }
      setMessages((prev) => [
        ...prev,
        {
          id: newId(),
          role: "assistant",
          error: true,
          retryOf: content,
          content: errorText,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
  });

  const sendMessage = useCallback(
    (text: string) => {
      const content = text.trim();
      if (!content || mutation.isPending) {
        return;
      }
      // Failed turns are UI-only; never send them back to the model as context.
      const history = messages
        .filter((message) => !message.error)
        .slice(-HISTORY_TURNS)
        .map((message) => ({ role: message.role, content: message.content }));
      setMessages((prev) => [
        ...prev.filter(
          (message) => !(message.error && message.retryOf === content),
        ),
        {
          id: newId(),
          role: "user",
          content,
          timestamp: new Date().toISOString(),
        },
      ]);
      const controller = new AbortController();
      abortRef.current = controller;
      mutation.mutate({ content, history, controller });
    },
    [messages, mutation],
  );

  const clearChat = useCallback(() => {
    const pending = abortRef.current;
    abortRef.current = null;
    pending?.abort();
    mutation.reset();
    setMessages([]);
  }, [mutation]);

  return {
    messages,
    isTyping: mutation.isPending,
    sendMessage,
    clearChat,
  };
}
