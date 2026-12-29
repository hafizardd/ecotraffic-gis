"use client";

import { useState } from "react";
import { SquarePen, Trash2 } from "lucide-react";
import BrandLogo from "@/components/ui/BrandLogo";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useLanguage } from "@/context/LanguageContext";
import useNow from "@/hooks/useNow";
import type { BangJoConversation } from "@/types";
import { groupByDay } from "@/utils/bangjoConversations";
import BangJoLamps from "./BangJoLamps";

function DeleteButton({ onConfirm }: { onConfirm: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("chat.delete")}
            title={t("chat.delete")}
          />
        }
      >
        <Trash2 aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverTitle>{t("chat.deleteTitle")}</PopoverTitle>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("action.cancel")}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t("chat.deleteConfirm")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// Never moves or resizes: the conversation slides over it, like the sidebar.
export default function BangJoHistory({
  open,
  conversations,
  pendingIds,
  activeId,
  onSelect,
  onRemove,
}: {
  open: boolean;
  conversations: BangJoConversation[];
  pendingIds: string[];
  activeId: string | undefined;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useLanguage();
  const now = useNow(60000);

  return (
    <aside
      inert={!open}
      aria-label={t("chat.history")}
      className="absolute inset-y-0 left-0 flex w-64 flex-col bg-surface pb-safe"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-4 font-heading text-base font-medium">
        <BrandLogo size={24} />
        {t("chat.title")}
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left font-medium transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0"
          onClick={() => onSelect(null)}
        >
          <SquarePen className="size-4" aria-hidden="true" />
          {t("chat.newChat")}
        </button>
        {now === null
          ? null
          : groupByDay(conversations, now).map((group) => (
              <section key={group.labelKey} className="mt-4">
                <h3 className="px-2 pb-1 text-caption text-muted-foreground">
                  {t(group.labelKey)}
                </h3>
                <ul>
                  {group.items.map((item) => (
                    <li
                      key={item.id}
                      data-active={item.id === activeId}
                      className="group/row flex items-center rounded-md transition-colors duration-150 hover:bg-accent data-[active=true]:bg-secondary"
                    >
                      <button
                        type="button"
                        aria-current={item.id === activeId ? "page" : undefined}
                        className="min-w-0 flex-1 truncate rounded-md px-2 py-2 text-left transition-colors duration-150 active:bg-pressed active:duration-0"
                        onClick={() => onSelect(item.id)}
                      >
                        {item.title}
                      </button>
                      {pendingIds.includes(item.id) ? (
                        <span role="img" aria-label={t("chat.pending")}>
                          <BangJoLamps state="cycle" />
                        </span>
                      ) : null}
                      <span className="opacity-0 group-hover/row:opacity-100 has-focus-visible:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
                        <DeleteButton onConfirm={() => onRemove(item.id)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
      </nav>
    </aside>
  );
}
