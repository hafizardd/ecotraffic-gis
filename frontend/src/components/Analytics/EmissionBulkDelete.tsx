"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { NumberInput, NumberInputStepper } from "@/components/ui/number-input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber } from "@/i18n/format";
import { deleteEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";

const SCOPES = ["beyond", "page"] as const;
type Scope = (typeof SCOPES)[number];

export default function EmissionBulkDelete({
  query,
  page,
  pageSize,
  totalPages,
  sort,
  order,
  onDeleted,
  disabled = false,
}: {
  query: AnalyticsQuery;
  page: number;
  pageSize: number;
  totalPages?: number;
  sort: string;
  order: "asc" | "desc";
  onDeleted: () => void;
  disabled?: boolean;
}) {
  const { t, lang } = useLanguage();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [scope, setScope] = useState<Scope>("beyond");
  const [target, setTarget] = useState(page);
  const [matched, setMatched] = useState<number | null>(null);

  const previewMutation = useMutation({
    mutationFn: async (review: boolean) => {
      const response = await deleteEmissionHistory(query, {
        page: target,
        page_size: pageSize,
        sort,
        order,
        scope,
        dry_run: true,
      });
      return { found: response.matched ?? 0, review };
    },
    onSuccess: ({ found, review }) => {
      setMatched(found);
      if (review && found > 0) {
        setOpen(false);
        setConfirming(true);
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      deleteEmissionHistory(query, {
        page: target,
        page_size: pageSize,
        sort,
        order,
        scope,
        dry_run: false,
      }),
    onSuccess: ({ deleted = 0 }) => {
      toast.success(
        t("delete.deleted", { n: formatLocalizedNumber(deleted, lang, 0) }),
      );
      onDeleted();
    },
    onError: () => {
      toast.error(t("delete.deleteError"));
    },
    onSettled: () => {
      setConfirming(false);
    },
  });

  const busy = previewMutation.isPending || deleteMutation.isPending;

  function changeOpen(next: boolean) {
    if (next) {
      setTarget(page);
      setMatched(null);
      previewMutation.reset();
    }
    setOpen(next);
  }

  const scopes = SCOPES.map((value) => ({
    value,
    label: t(`delete.scope.${value}`),
  }));
  const matchedText = formatLocalizedNumber(matched, lang, 0);

  return (
    <>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger
          render={<Button variant="destructive" disabled={disabled} />}
        >
          <Trash2 aria-hidden="true" />
          {t("delete.trigger")}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <PopoverTitle>{t("delete.panelAria")}</PopoverTitle>
          <Field>
            <FieldLabel>{t("delete.scope")}</FieldLabel>
            <Select
              items={scopes}
              value={scope}
              disabled={busy}
              onValueChange={(value) => {
                const next = SCOPES.find((item) => item === value);
                if (!next) {
                  return;
                }
                setScope(next);
                setTarget(
                  next === "page" && totalPages !== undefined
                    ? Math.min(target, totalPages)
                    : target,
                );
                setMatched(null);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {scopes.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <NumberInput
              value={target}
              min={1}
              max={scope === "page" ? totalPages : undefined}
              disabled={busy}
              onValueChange={(value) => {
                setTarget(value ?? 1);
                setMatched(null);
              }}
            >
              <FieldLabel>
                {t("delete.page")}
                {totalPages !== undefined
                  ? ` ${t("delete.of", {
                      total: formatLocalizedNumber(totalPages, lang, 0),
                    })}`
                  : null}
              </FieldLabel>
              <NumberInputStepper
                decrementLabel={t("delete.prevPage")}
                incrementLabel={t("delete.nextPage")}
              />
            </NumberInput>
          </Field>
          <p className="text-caption text-muted-foreground">
            {t("delete.note")}
          </p>
          {matched !== null && (
            <p role="status" className="font-medium">
              {t("delete.matched", { n: matchedText })}
            </p>
          )}
          {previewMutation.isError ? (
            <p role="alert" className="text-destructive">
              {t("delete.previewError")}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => previewMutation.mutate(false)}
            >
              {t("delete.preview")}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => previewMutation.mutate(true)}
            >
              {t("delete.action")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("delete.confirm", { n: matchedText })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("delete.confirmMeta")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("action.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => deleteMutation.mutate()}
            >
              {t("delete.confirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
