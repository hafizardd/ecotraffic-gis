"use client";

import { useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import { formatWindowRangeWib } from "@/i18n/format";
import type { EmissionAnalyticsFilter } from "@/types";

const RANGES: { value: EmissionAnalyticsFilter["timeRange"]; key: string }[] = [
    { value: "newest", key: "range.newest" },
    { value: "1h", key: "range.1h" },
    { value: "3h", key: "range.3h" },
    { value: "12h", key: "range.12h" },
    { value: "24h", key: "range.24h" },
];

function toLocalInput(value: string | null): string {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(+date) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function AnalyticsFilters({ ariaLabelKey = "range.aria" }: { ariaLabelKey?: string }) {
    const { filter, setFilter, refresh } = useEmissionAnalytics();
    const { t, lang } = useLanguage();
    const [customOpen, setCustomOpen] = useState(false);
    const [fromText, setFromText] = useState("");
    const [toText, setToText] = useState("");
    const [rangeError, setRangeError] = useState<string | null>(null);
    const customApplied = Boolean(filter.from && filter.to);
    const active = customApplied ? "custom" : filter.timeRange;

    function selectPreset(value: EmissionAnalyticsFilter["timeRange"]) {
        setCustomOpen(false);
        setRangeError(null);
        setFilter({ timeRange: value, from: null, to: null });
    }

    function toggleCustom() {
        if (!customOpen) {
            setFromText(filter.from ? toLocalInput(filter.from) : "");
            setToText(filter.to ? toLocalInput(filter.to) : "");
        }
        setRangeError(null);
        setCustomOpen((value) => !value);
    }

    function applyCustom(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const start = new Date(fromText);
        const end = new Date(toText);
        if (!fromText || !toText || !Number.isFinite(+start) || !Number.isFinite(+end) || start >= end || +end - +start > 31 * 86400000) {
            setRangeError(t("range.error"));
            return;
        }
        setRangeError(null);
        setCustomOpen(false);
        setFilter({ from: start.toISOString(), to: end.toISOString() });
    }

    return (
        <>
            <div className="toolbar" role="group" aria-label={t(ariaLabelKey)}>
                <span className="toolbar-label">{t("range.label")}</span>
                <div className="seg" role="group" aria-label={t(ariaLabelKey)}>
                    {RANGES.map((range) => (
                        <button
                            key={range.value}
                            type="button"
                            aria-pressed={active === range.value}
                            onClick={() => selectPreset(range.value)}
                        >
                            {t(range.key)}
                        </button>
                    ))}
                    <button type="button" aria-pressed={active === "custom" || customOpen} onClick={toggleCustom}>
                        {t("range.custom")}
                    </button>
                </div>
                {customApplied && <span className="range-echo">{formatWindowRangeWib(filter.from, filter.to, lang)}</span>}
                <span className="toolbar-note">{t("range.zone")}</span>
                <div className="toolbar-actions">
                    <button type="button" className="btn" onClick={refresh}>
                        <RefreshCw size={15} aria-hidden="true" />
                        {t("action.refresh")}
                    </button>
                </div>
            </div>
            {customOpen && (
                <form className="range-panel" onSubmit={applyCustom}>
                    <label className="range-field">
                        {t("range.from")}
                        <input type="datetime-local" name="from" required value={fromText} onChange={(event) => setFromText(event.target.value)} />
                    </label>
                    <label className="range-field">
                        {t("range.to")}
                        <input type="datetime-local" name="to" required value={toText} onChange={(event) => setToText(event.target.value)} />
                    </label>
                    <button type="submit" className="btn btn-primary">{t("range.apply")}</button>
                    {rangeError && <p className="form-error" role="alert">{rangeError}</p>}
                </form>
            )}
        </>
    );
}
