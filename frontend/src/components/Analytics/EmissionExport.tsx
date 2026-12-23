"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { useLanguage } from "@/context/LanguageContext";
import { exportEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";

export default function EmissionExport({
  query,
  disabled = false,
}: {
  query: AnalyticsQuery;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      await exportEmissionHistory(query, "csv");
    } catch {
      toast.error(t("export.error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      variant="outline"
      disabled={disabled || busy}
      title={t("history.exportNote")}
      onClick={() => void download()}
    >
      {busy ? <Spinner aria-hidden="true" /> : <Download aria-hidden="true" />}
      {t("action.export")}
    </Button>
  );
}
