"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLanguage } from "@/context/LanguageContext";
import { stripInternalIds } from "@/i18n/format";
import { fetchBangJoReply } from "@/services/api";
import type { BangJoConversation, BangJoMessage } from "@/types";
import {
  asksAboutNow,
  toTurns,
  trendSeriesFor,
  vehiclesInView,
} from "@/utils/bangjoConversations";
import { formatBangJoError } from "@/utils/bangjoError";
import { parseStoredBangJoConversations } from "@/utils/schemas";
import { CAMERA_EMISSIONS_KEY, type CameraEmissions } from "./useLiveEmissions";

const CONVERSATIONS_KEY = "ecotraffic.bangjo.conversations";
// Per tab, so a refresh returns to the same conversation.
const ACTIVE_KEY = "ecotraffic.bangjo.active";
const MAX_CONVERSATIONS = 30;
const MAX_MESSAGES = 40;
// Question and answer pairs. The backend keeps up to 10 messages and trims further to its token budget.
const HISTORY_TURNS = 3;
const REQUEST_TIMEOUT_MS = 45000;

interface AskVariables {
  conversationId: string;
  content: string;
  history: { role: "user" | "assistant"; content: string }[];
  controller: AbortController;
}

function newMessage(
  message: Omit<BangJoMessage, "id" | "timestamp">,
): BangJoMessage {
  return {
    ...message,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
}

function loadConversations(): BangJoConversation[] {
  try {
    return parseStoredBangJoConversations(
      window.localStorage.getItem(CONVERSATIONS_KEY),
    );
  } catch {
    return [];
  }
}

function loadActiveId(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

/** Client-only: the drawer that uses it is loaded with `ssr: false`. */
export default function useBangJoChat() {
  const { lang, t } = useLanguage();
  const queryClient = useQueryClient();
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(loadActiveId);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  // The answer that just arrived is the only one that plays its entrance.
  const [freshId, setFreshId] = useState<string | null>(null);
  const controllersRef = useRef(new Map<string, AbortController>());

  useEffect(() => {
    try {
      const next = JSON.stringify(conversations);
      // Unchanged when it came from another tab; writing would echo it back.
      if (next !== window.localStorage.getItem(CONVERSATIONS_KEY)) {
        window.localStorage.setItem(CONVERSATIONS_KEY, next);
      }
    } catch {
      /* storage full or blocked: the chat still works in memory */
    }
  }, [conversations]);

  // Another tab changed the list. Two tabs answering at once can still race.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CONVERSATIONS_KEY) {
        setConversations(parseStoredBangJoConversations(event.newValue));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(ACTIVE_KEY, activeId ?? "");
    } catch {
      /* storage blocked: a refresh opens a new conversation */
    }
  }, [activeId]);

  useEffect(() => {
    const controllers = controllersRef.current;
    return () => controllers.forEach((controller) => controller.abort());
  }, []);

  const append = (conversationId: string, message: BangJoMessage) =>
    setConversations((previous) =>
      previous.map((item) =>
        item.id === conversationId
          ? {
              ...item,
              updatedAt: message.timestamp,
              messages: [...item.messages, message],
            }
          : item,
      ),
    );

  /** False when the request was stopped or its conversation deleted. */
  const settle = ({ conversationId, controller }: AskVariables): boolean => {
    if (controllersRef.current.get(conversationId) !== controller) {
      return false;
    }
    controllersRef.current.delete(conversationId);
    setPendingIds((previous) => previous.filter((id) => id !== conversationId));
    return true;
  };

  const { mutate } = useMutation({
    mutationFn: async ({ content, history, controller }: AskVariables) => {
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        return await fetchBangJoReply(
          content,
          history,
          lang,
          controller.signal,
        );
      } finally {
        clearTimeout(timeout);
      }
    },
    onSuccess: (reply, variables) => {
      if (!settle(variables)) {
        return;
      }
      const answered = !reply.blocked && Boolean(reply.answer?.content);
      let content: string;
      if (reply.blocked) {
        content = reply.message ?? t("chat.error.blocked");
      } else if (reply.answer?.content) {
        content = stripInternalIds(reply.answer.content);
      } else if (reply.detail) {
        content = stripInternalIds(reply.detail);
      } else {
        content = t("chat.error.noScope");
      }
      const reading = Object.values(
        queryClient.getQueryData<CameraEmissions>(CAMERA_EMISSIONS_KEY) ?? {},
      )[0];
      const message = newMessage({
        role: "assistant",
        content,
        citations: reply.answer?.citations?.map((citation) => ({
          label: citation.label,
          source: citation.source ?? undefined,
        })),
        contextLabel: stripInternalIds(reply.context_label ?? "") || undefined,
        trendSeries: answered
          ? trendSeriesFor(variables.content, content)
          : undefined,
        seen:
          answered && asksAboutNow(variables.content)
            ? vehiclesInView(reading, Date.now())
            : undefined,
      });
      setFreshId(message.id);
      append(variables.conversationId, message);
    },
    onError: (error, variables) => {
      if (!settle(variables)) {
        return;
      }
      append(
        variables.conversationId,
        newMessage({
          role: "assistant",
          error: true,
          content: formatBangJoError(
            error,
            variables.controller.signal.aborted,
            t,
          ),
        }),
      );
    },
  });

  const active = conversations.find((item) => item.id === activeId);

  /** Asks in the open conversation, replacing everything from `replaceId` on. */
  const send = useCallback(
    (text: string, replaceId?: string) => {
      const content = text.trim();
      if (!content || (activeId && controllersRef.current.has(activeId))) {
        return;
      }
      const index = active?.messages.findIndex((item) => item.id === replaceId);
      const kept =
        index === undefined || index < 0
          ? (active?.messages ?? [])
          : (active?.messages.slice(0, index) ?? []);
      const question = newMessage({ role: "user", content });
      const conversation: BangJoConversation = {
        id: active?.id ?? crypto.randomUUID(),
        title: kept.length ? (active?.title ?? content) : content,
        updatedAt: question.timestamp,
        messages: [...kept, question].slice(-MAX_MESSAGES),
      };
      setConversations((previous) =>
        [
          conversation,
          ...previous.filter((item) => item.id !== conversation.id),
        ].slice(0, MAX_CONVERSATIONS),
      );
      setActiveId(conversation.id);
      setPendingIds((previous) => [...previous, conversation.id]);

      const controller = new AbortController();
      controllersRef.current.set(conversation.id, controller);
      mutate({
        conversationId: conversation.id,
        content,
        // Failed and stopped turns are UI-only; the model never sees them.
        history: toTurns(kept)
          .filter(({ answer }) => answer && !answer.error && !answer.stopped)
          .slice(-HISTORY_TURNS)
          .flatMap(({ question: asked, answer }) => [
            { role: "user" as const, content: asked.content },
            { role: "assistant" as const, content: answer?.content ?? "" },
          ]),
        controller,
      });
    },
    [active, activeId, mutate],
  );

  const cancel = (conversationId: string) => {
    const controller = controllersRef.current.get(conversationId);
    controllersRef.current.delete(conversationId);
    setPendingIds((previous) => previous.filter((id) => id !== conversationId));
    controller?.abort();
  };

  const stop = () => {
    if (!activeId || !controllersRef.current.has(activeId)) {
      return;
    }
    cancel(activeId);
    append(
      activeId,
      newMessage({ role: "assistant", content: "", stopped: true }),
    );
  };

  const open = (conversationId: string | null) => {
    setFreshId(null);
    setActiveId(conversationId);
  };

  const remove = (conversationId: string) => {
    cancel(conversationId);
    setConversations((previous) =>
      previous.filter((item) => item.id !== conversationId),
    );
    if (conversationId === activeId) {
      open(null);
    }
  };

  return {
    conversations,
    pendingIds,
    active,
    pending: active !== undefined && pendingIds.includes(active.id),
    freshId,
    send,
    stop,
    open,
    remove,
    /** Call when the chat closes, so reopening does not replay the entrance. */
    settleReveal: () => setFreshId(null),
  };
}

export type BangJoChat = ReturnType<typeof useBangJoChat>;
