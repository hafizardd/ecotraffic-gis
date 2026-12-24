"use client";

import { useMutation } from "@tanstack/react-query";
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
  const { mutate, isPending } = useMutation({
    mutationFn: () => exportEmissionHistory(query, "csv"),
    onError: () => {
      toast.error(t("export.error"));
    },
  });

  return (
    <Button
      variant="outline"
      disabled={disabled || isPending}
      title={t("history.exportNote")}
      onClick={() => mutate()}
    >
      {isPending ? (
        <Spinner aria-hidden="true" />
      ) : (
        <Download aria-hidden="true" />
      )}
      {t("action.export")}
    </Button>
  );
}
