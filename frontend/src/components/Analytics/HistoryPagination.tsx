"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { clampPage } from "@/utils/emissionAnalytics";
import { useLanguage } from "@/context/LanguageContext";
import { formatLocalizedNumber } from "@/i18n/format";

const PAGE_SIZE_OPTIONS = [8, 16, 25, 50];

interface HistoryPaginationProps {
    displayedCount: number;
    total: number;
    pageSize: number;
    onPageSizeChange: (size: number) => void;
    page: number;
    totalPages: number;
    onPageChange: (next: number) => void;
    loading: boolean;
    hasData: boolean;
}

export default function HistoryPagination({ displayedCount, total, pageSize, onPageSizeChange, page, totalPages, onPageChange, loading, hasData }: HistoryPaginationProps) {
    const { t, lang } = useLanguage();
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [pageText, setPageText] = useState(String(page));
    const [lastPage, setLastPage] = useState(page);
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const listId = useId();

    if (page !== lastPage) { setLastPage(page); setPageText(String(page)); }

    useEffect(() => {
        if (!open) return;
        const closeOnOutside = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener("pointerdown", closeOnOutside);
        return () => document.removeEventListener("pointerdown", closeOnOutside);
    }, [open]);

    function openList() {
        setActive(Math.max(0, PAGE_SIZE_OPTIONS.indexOf(pageSize)));
        setOpen(true);
    }
    function commitSize(size: number) {
        onPageSizeChange(size);
        setOpen(false);
        window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
    function onTriggerKeyDown(event: React.KeyboardEvent) {
        if (!open) {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) { event.preventDefault(); openList(); }
            return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setActive((current) => (current + (event.key === "ArrowDown" ? 1 : -1) + PAGE_SIZE_OPTIONS.length) % PAGE_SIZE_OPTIONS.length);
        } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); commitSize(PAGE_SIZE_OPTIONS[active]); }
        else if (event.key === "Escape") { event.preventDefault(); setOpen(false); triggerRef.current?.focus(); }
        else if (event.key === "Tab") { setOpen(false); }
    }
    function commitPage() {
        const next = clampPage(pageText, totalPages);
        setPageText(String(next));
        if (next !== page) onPageChange(next);
    }

    const from = total > 0 && displayedCount > 0 ? (page - 1) * pageSize + 1 : 0;
    const to = from > 0 ? from + displayedCount - 1 : 0;

    return (
        <nav className="table-foot" aria-label={t("pager.aria")}>
            <div className="pager" ref={rootRef}>
                <span className="table-count">{t("pager.count", { from: formatLocalizedNumber(from, lang, 0), to: formatLocalizedNumber(to, lang, 0), total: formatLocalizedNumber(total, lang, 0) })}</span>
                <span className="pager-size">
                    <button
                        ref={triggerRef}
                        type="button"
                        role="combobox"
                        className="pager-select"
                        aria-haspopup="listbox"
                        aria-expanded={open}
                        aria-controls={listId}
                        aria-activedescendant={open ? `${listId}-option-${active}` : undefined}
                        aria-label={t("pager.pageSize")}
                        title={t("pager.pageSize")}
                        onClick={() => (open ? setOpen(false) : openList())}
                        onKeyDown={onTriggerKeyDown}
                    >
                        {formatLocalizedNumber(pageSize, lang, 0)}
                        <ChevronDown size={12} aria-hidden="true" />
                    </button>
                    {open && (
                        <div className="pager-menu">
                            <ul role="listbox" id={listId} aria-label={t("pager.pageSize")} className="m-0 list-none p-0">
                                {PAGE_SIZE_OPTIONS.map((size, index) => (
                                    <li id={`${listId}-option-${index}`} key={size} role="option" aria-selected={size === pageSize}>
                                        <button
                                            type="button"
                                            tabIndex={-1}
                                            data-active={index === active ? "true" : undefined}
                                            onMouseEnter={() => setActive(index)}
                                            onClick={() => commitSize(size)}
                                        >
                                            <span>{formatLocalizedNumber(size, lang, 0)}</span>
                                            {size === pageSize && <Check aria-hidden="true" />}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </span>
            </div>
            <div className="pager-nav">
                <input
                    type="text"
                    inputMode="numeric"
                    className="pager-input"
                    value={pageText}
                    disabled={loading || !hasData}
                    aria-label={t("pager.pageAria")}
                    onChange={(event) => setPageText(event.target.value)}
                    onBlur={commitPage}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commitPage(); } }}
                />
                <span>{t("pager.ofPages", { total: formatLocalizedNumber(totalPages, lang, 0) })}</span>
                <button type="button" className="page-btn" aria-label={t("pager.prev")} disabled={loading || page <= 1} onClick={() => onPageChange(page - 1)}><ChevronLeft size={12} aria-hidden="true" /></button>
                <button type="button" className="page-btn" aria-label={t("pager.next")} disabled={loading || !hasData || page >= totalPages} onClick={() => onPageChange(page + 1)}><ChevronRight size={12} aria-hidden="true" /></button>
            </div>
        </nav>
    );
}
