import { ArrowDown, ArrowUp } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";

export default function HistorySortButton({
  order,
  onToggle,
  compact = false,
}: {
  order: "asc" | "desc";
  onToggle: () => void;
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const Arrow = order === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      className={cn(
        "relative -mx-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-foreground transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5",
        compact && "gap-0.5 text-xs font-medium @sm:text-caption",
      )}
      aria-label={t("history.sortTime")}
      onClick={onToggle}
    >
      {t("table.time")}
      <Arrow className="size-3.5" aria-hidden="true" />
    </button>
  );
}
