"use client";

import { useRef, useState } from "react";
import {
  Maximize2,
  PanelLeft,
  PanelRight,
  SquarePen,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useLanguage } from "@/context/LanguageContext";
import type { BangJoChat } from "@/hooks/useBangJoChat";
import { SUGGESTED_QUESTION_KEYS } from "@/utils/bangjoSuggestedQuestions";
import BangJoComposer from "./BangJoComposer";
import BangJoGreeting from "./BangJoGreeting";
import BangJoHistory from "./BangJoHistory";
import BangJoQuestions from "./BangJoQuestions";
import BangJoThread from "./BangJoThread";

function HeaderButton({
  icon: Icon,
  label,
  ...props
}: { icon: LucideIcon; label: string } & Omit<
  React.ComponentProps<typeof Button>,
  "children"
>) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}

export default function BangJoPanel({
  chat,
  mobile,
  docked,
  onDockedChange,
  historyOpen,
  onHistoryOpenChange,
}: {
  chat: BangJoChat;
  mobile: boolean;
  docked: boolean;
  onDockedChange: (next: boolean) => void;
  historyOpen: boolean;
  onHistoryOpenChange: (next: boolean) => void;
}) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Unsent text by conversation; it outlives closing the chat.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const { active } = chat;
  const draftKey = active?.id ?? "new";
  const narrow = mobile || docked;
  // Beside a narrow chat the list covers it, so picking something closes it.
  const covered = narrow && historyOpen;

  // On a phone, focusing the field would bring the keyboard up over the answer.
  const focusComposer = () => {
    if (!mobile) {
      inputRef.current?.focus();
    }
  };

  const send = (text: string, replaceId?: string) => {
    chat.send(text, replaceId);
    focusComposer();
  };

  const openConversation = (id: string | null) => {
    chat.open(id);
    if (narrow) {
      onHistoryOpenChange(false);
    }
    focusComposer();
  };

  const questions = (
    <BangJoQuestions
      label={t("chat.suggested")}
      questionKeys={SUGGESTED_QUESTION_KEYS}
      onSelect={send}
    />
  );

  return (
    <DrawerContent
      // Focusing the field on a phone would cover the panel with the keyboard.
      initialFocus={mobile ? "content" : () => inputRef.current}
      surface="background"
      square
      borderless={!docked}
      safeArea
      data-docked={docked}
      className="w-full! sm:max-w-none! md:data-[docked=true]:w-100!"
    >
      <div className="relative min-h-0 flex-1 overflow-clip">
        <BangJoHistory
          open={historyOpen}
          conversations={chat.conversations}
          pendingIds={chat.pendingIds}
          activeId={active?.id}
          onSelect={openConversation}
          onRemove={chat.remove}
        />
        {/* Its left edge slides over the list. A narrow chat moves instead of
            shrinking, so its text never rewraps. */}
        <div
          data-history={historyOpen}
          data-narrow={narrow}
          className="absolute inset-y-0 -left-px right-0 flex flex-col border-l bg-background transition-slide duration-200 ease-out data-[history=true]:data-[narrow=false]:left-64 data-[history=true]:data-[narrow=true]:translate-x-64"
        >
          <header className="flex h-12 shrink-0 items-center gap-1 px-1">
            <HeaderButton
              icon={PanelLeft}
              label={t("chat.history")}
              aria-expanded={historyOpen}
              onClick={() => onHistoryOpenChange(!historyOpen)}
            />
            <DrawerTitle className="min-w-0 flex-1">
              <span className="block truncate">
                {active?.title ?? t("chat.title")}
              </span>
            </DrawerTitle>
            {active ? (
              <HeaderButton
                icon={SquarePen}
                label={t("chat.newChat")}
                onClick={() => openConversation(null)}
              />
            ) : null}
            {mobile ? null : (
              <HeaderButton
                icon={docked ? Maximize2 : PanelRight}
                label={t(docked ? "chat.expand" : "chat.dock")}
                onClick={() => onDockedChange(!docked)}
              />
            )}
            <DrawerClose
              render={<HeaderButton icon={X} label={t("chat.close")} />}
            />
          </header>
          <div inert={covered} className="flex min-h-0 flex-1 flex-col">
            {active ? (
              <BangJoThread
                key={active.id}
                conversation={active}
                pending={chat.pending}
                freshId={chat.freshId}
                mobile={mobile}
                onSend={send}
              />
            ) : (
              <BangJoGreeting>{narrow ? questions : null}</BangJoGreeting>
            )}
            <BangJoComposer
              inputRef={inputRef}
              pending={chat.pending}
              started={active !== undefined}
              value={drafts[draftKey] ?? ""}
              onValueChange={(value) =>
                setDrafts((previous) => ({ ...previous, [draftKey]: value }))
              }
              onSend={send}
              onStop={() => {
                chat.stop();
                focusComposer();
              }}
            />
            {/* Gives up its height on the first question, so the composer
                glides from the middle of the page to the bottom. */}
            <div
              data-started={narrow || active !== undefined}
              className="min-h-0 grow basis-0 overflow-hidden transition-grow duration-300 ease-out data-[started=true]:grow-0"
            >
              {narrow || active ? null : (
                <div className="mx-auto max-w-3xl px-4 pt-1">{questions}</div>
              )}
            </div>
          </div>
          {covered ? (
            <button
              type="button"
              className="absolute inset-0"
              aria-label={t("chat.history")}
              onClick={() => onHistoryOpenChange(false)}
            />
          ) : null}
        </div>
      </div>
    </DrawerContent>
  );
}
