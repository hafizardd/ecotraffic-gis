"use client";
import * as Pagination from "@ui-sdk/react/pagination";
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { NumberInput, NumberInputControl } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber } from "@/i18n/format";

const PAGE_SIZES = ["8", "16", "25", "50"];

export default function HistoryPagination({
  displayedCount,
  total,
  pageSize,
  onPageSizeChange,
  page,
  totalPages,
  onPageChange,
}: {
  displayedCount: number;
  total: number;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  page: number;
  totalPages: number;
  onPageChange: (next: number) => void;
}) {
  const { t, lang } = useLanguage();
  const from = displayedCount > 0 ? (page - 1) * pageSize + 1 : 0;
  const to = from > 0 ? from + displayedCount - 1 : 0;
  const step = cn(
    buttonVariants({ variant: "outline", size: "icon" }),
    "size-9 pointer-coarse:size-11 data-disabled:pointer-events-none data-disabled:opacity-50",
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-3 text-caption text-muted-foreground tabular-nums md:px-6">
      <div className="flex items-center gap-3">
        <Select
          items={PAGE_SIZES}
          value={String(pageSize)}
          onValueChange={(value) => {
            if (value) onPageSizeChange(Number(value));
          }}
        >
          <SelectTrigger size="sm" aria-label={t("pager.pageSize")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="min-w-20">
            {PAGE_SIZES.map((size) => (
              <SelectItem key={size} value={size}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {t("pager.count", {
          from: formatLocalizedNumber(from, lang, 0),
          to: formatLocalizedNumber(to, lang, 0),
          total: formatLocalizedNumber(total, lang, 0),
        })}
      </div>
      <Pagination.Pagination
        aria-label={t("pager.aria")}
        page={page}
        pageCount={totalPages}
        onPageChange={onPageChange}
        className="flex items-center gap-2"
      >
        <Pagination.PaginationPrevious
          aria-label={t("pager.prev")}
          className={step}
        >
          <ChevronLeft aria-hidden="true" />
        </Pagination.PaginationPrevious>
        <NumberInput
          key={page}
          defaultValue={page}
          min={1}
          max={totalPages}
          onValueCommit={(value) => {
            if (value != null && value !== page) onPageChange(value);
          }}
        >
          <NumberInputControl
            aria-label={t("pager.pageAria")}
            className="text-foreground"
          />
        </NumberInput>
        {t("pager.ofPages", {
          total: formatLocalizedNumber(totalPages, lang, 0),
        })}
        <Pagination.PaginationNext
          aria-label={t("pager.next")}
          className={step}
        >
          <ChevronRight aria-hidden="true" />
        </Pagination.PaginationNext>
      </Pagination.Pagination>
    </div>
  );
}
