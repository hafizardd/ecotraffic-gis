"use client";

import { cn } from "@/lib/utils";
import { useEmissionsConnection } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import useNow from "@/hooks/useNow";
import { formatTimeWib } from "@/i18n/format";

// An open socket is not fresh data: past this age the readings are late.
const FRESH_MS = 30000;

const TONES = {
  live: { labelKey: "status.live", dot: "bg-success" },
  connecting: { labelKey: "status.connecting", dot: "bg-warning" },
  delayed: { labelKey: "status.delayed", dot: "bg-warning" },
  offline: { labelKey: "status.offline", dot: "bg-destructive" },
} as const;

export default function ConnectionStatus({
  className,
}: {
  className?: string;
}) {
  const { connectionStatus, lastMessageAt } = useEmissionsConnection();
  const { t, lang } = useLanguage();
  const now = useNow();

  const late =
    lastMessageAt != null &&
    now != null &&
    now - Date.parse(lastMessageAt) > FRESH_MS;
  let tone: (typeof TONES)[keyof typeof TONES] = TONES.live;
  if (connectionStatus === "disconnected") {
    tone = TONES.offline;
  } else if (connectionStatus === "connecting" || lastMessageAt == null) {
    tone = TONES.connecting;
  } else if (late) {
    tone = TONES.delayed;
  }
  const updatedAt = formatTimeWib(lastMessageAt, lang);

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-caption text-muted-foreground",
        className,
      )}
    >
      <span className={cn("size-2 shrink-0", tone.dot)} aria-hidden="true" />
      <span role="status" className="font-medium text-foreground">
        {t(tone.labelKey)}
      </span>
      <span className="truncate tabular-nums">
        {updatedAt
          ? t("status.lastFrame", { t: updatedAt })
          : t("status.waiting")}
      </span>
    </div>
  );
}
