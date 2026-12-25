"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { useLanguage } from "@/context/LanguageContext";
import { exportEmissionHistory, ExportRequestError } from "@/services/api";
import type { AnalyticsQuery } from "@/types";

export default function EmissionExport({
  resolveQuery,
  order,
  rangeSummary,
  filename,
  disabled = false,
}: {
  resolveQuery: () => AnalyticsQuery;
  order: "asc" | "desc";
  rangeSummary: string;
  filename: string;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const { mutate, isPending } = useMutation({
    mutationFn: async () => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      await exportEmissionHistory(resolveQuery(), "csv", {
        order,
        filename,
        signal: controller.signal,
      });
    },
    onError: (error) => {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (error instanceof ExportRequestError) {
        if (error.status === 413) {
          toast.error(t("export.tooLarge"));
          return;
        }
        if (error.status === 422) {
          toast.error(t("export.invalidRange"));
          return;
        }
        if (error.status === 503) {
          toast.error(t("export.unavailable"));
          return;
        }
      }
      toast.error(t("export.error"));
    },
  });

  function confirmExport() {
    setOpen(false);
    mutate();
  }

  const popoverOpen = open && !disabled;

  return (
    <Popover
      open={popoverOpen}
      onOpenChange={(next) => {
        if (!disabled && !isPending) {
          setOpen(next);
        }
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            disabled={disabled || isPending}
            title={t("history.exportNote")}
          />
        }
      >
        {isPending ? (
          <Spinner aria-hidden="true" />
        ) : (
          <Download aria-hidden="true" />
        )}
        {t("action.export")}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t("export.confirmTitle")}>
        <PopoverHeader>
          <PopoverTitle>{t("export.confirmTitle")}</PopoverTitle>
          <PopoverDescription>
            {t("export.confirmBody", { range: rangeSummary })}
          </PopoverDescription>
        </PopoverHeader>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("action.cancel")}
          </Button>
          <Button disabled={disabled || isPending} onClick={confirmExport}>
            {t("action.export")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
