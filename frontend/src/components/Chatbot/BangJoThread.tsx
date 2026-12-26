"use client";

import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { useLanguage } from "@/context/LanguageContext";
import type { BangJoConversation } from "@/types";
import { toTurns } from "@/utils/bangjoConversations";
import BangJoAnswer from "./BangJoAnswer";
import BangJoQuestion from "./BangJoQuestion";
import BangJoThinking from "./BangJoThinking";

/** The newest question moves to the top and its answer lands below it. */
export default function BangJoThread({
  conversation,
  pending,
  freshId,
  mobile,
  onSend,
}: {
  conversation: BangJoConversation;
  pending: boolean;
  freshId: string | null;
  mobile: boolean;
  onSend: (text: string, replaceId?: string) => void;
}) {
  const { t } = useLanguage();
  const turns = toTurns(conversation.messages);
  const lastId = turns.at(-1)?.id;

  return (
    <div className="min-h-0 flex-1 basis-0">
      <MessageScrollerProvider
        defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={0}
      >
        <MessageScroller>
          <MessageScrollerViewport
            aria-label={t("chat.logAria")}
            // With a mouse, dragging here selects text; on a phone it swipes.
            data-drawer-no-drag={mobile ? undefined : ""}
          >
            <MessageScrollerContent aria-busy={pending}>
              {turns.map(({ id, question, answer }) => {
                const last = id === lastId;
                return (
                  <MessageScrollerItem
                    key={id}
                    messageId={id}
                    scrollAnchor={last}
                  >
                    <div className="mx-auto flex w-full max-w-3xl flex-col px-4 pt-6 pb-2 wrap-anywhere">
                      <BangJoQuestion
                        message={question}
                        last={last}
                        disabled={pending}
                        onEdit={onSend}
                      />
                      {last && pending ? (
                        <BangJoThinking />
                      ) : (
                        <BangJoAnswer
                          message={answer}
                          fresh={answer !== undefined && answer.id === freshId}
                          onRetry={
                            last
                              ? () => onSend(question.content, question.id)
                              : undefined
                          }
                        />
                      )}
                    </div>
                  </MessageScrollerItem>
                );
              })}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton
            aria-label={t("chat.scrollEnd")}
            title={t("chat.scrollEnd")}
          />
        </MessageScroller>
      </MessageScrollerProvider>
    </div>
  );
}
