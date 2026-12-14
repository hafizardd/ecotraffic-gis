"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { exportEmissionHistory } from "@/services/api";
import type { AnalyticsQuery } from "@/types";

export default function EmissionExport({ query, disabled = false }: { query: AnalyticsQuery; disabled?: boolean }) {
    const { t } = useLanguage();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    async function download() {
        setBusy(true);
        setError(null);
        try {
            await exportEmissionHistory(query, "csv");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t("export.error"));
        } finally {
            setBusy(false);
        }
    }
    return (
        <>
            <button
                type="button"
                className="btn"
                disabled={disabled || busy}
                title={t("history.exportNote")}
                onClick={() => void download()}
            >
                <Download size={15} aria-hidden="true" />
                {busy ? t("action.exporting") : t("action.export")}
            </button>
            {error && <span role="alert" className="toolbar-error">{error}</span>}
        </>
    );
}
