"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { EMISSION_DEFINITIONS } from "@/constants/emissions";
import { fetchLatestSegmentEmissions } from "@/services/api";
import { isNewerSegment } from "@/utils/emissionAnalytics";
import { EMPTY_VALUE, formatG, formatKg, formatTimeWib } from "@/i18n/format";
import type { LatestSegmentEmissionsResponse } from "@/types";
import Skeleton from "@/components/ui/Skeleton";

const DISPLAY_ORDER = ["co2", "co", "nox", "tsp", "so2", "hc", "ch4", "n2o"] as const;
const ORDERED_POLLUTANTS = [...EMISSION_DEFINITIONS].sort(
    (a, b) => DISPLAY_ORDER.indexOf(a.key) - DISPLAY_ORDER.indexOf(b.key),
);

export default function RealtimePollutants() {
    const { segmentEmissionMap } = useEmissionsContext();
    const { t, lang } = useLanguage();
    const [reload, setReload] = useState(0);
    const [result, setResult] = useState<{ key: string; value?: LatestSegmentEmissionsResponse; error?: string }>({ key: "" });
    const key = `latest:${reload}`;
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            try {
                const value = await fetchLatestSegmentEmissions({ source_mode: "CSV_AND_LIVE" }, controller.signal);
                if (!controller.signal.aborted) setResult({ key, value });
            } catch (error) {
                if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : "error" });
            }
        };
        const debounce = setTimeout(() => void load(), 150);
        const timer = setInterval(() => void load(), 15000);
        return () => { controller.abort(); clearTimeout(debounce); clearInterval(timer); };
    }, [key, segmentEmissionMap]);
    const loading = result.key !== key;
    const loadedSummary = loading ? undefined : result.value?.summary;
    // One segment is mapped to the live camera; its WebSocket payload is fresher
    // than the polled summary, so prefer it when newer.
    const liveSegment = [...segmentEmissionMap.values()][0];
    const matches = liveSegment
        && (!loadedSummary?.observed_at || !loadedSummary.processed_at || isNewerSegment(liveSegment, {
            observed_at: loadedSummary.observed_at, processed_at: loadedSummary.processed_at,
        }));
    const summary = matches ? { ...liveSegment, segment_count: 1 } : loadedSummary;
    const isLoading = loading && !matches;
    const rates = summary?.emissions_kg_h;
    const hasRates = Boolean(rates && EMISSION_DEFINITIONS.some(({ key: pollutant }) => rates[pollutant] != null));
    const observed = formatTimeWib(summary?.observed_at, lang);

    return (
        <section aria-label={t("emisi.pollutants.aria")} aria-busy={isLoading}>
            <p className="poll-meta-line">
                <span>{t("emisi.latestMeta")}</span>
                {observed && hasRates && <span>{t("emisi.latestObserved", { t: observed })}</span>}
            </p>
            {isLoading ? (
                <div className="pollutant-grid" aria-hidden="true">
                    {ORDERED_POLLUTANTS.map(({ key: pollutant }) => (
                        <div className="poll-card" key={pollutant}>
                            <Skeleton height={10} width="45%" />
                            <div className="mt-2.5"><Skeleton height={25} width="62%" /></div>
                            <div className="mt-2.5"><Skeleton height={10} width="100%" /></div>
                        </div>
                    ))}
                </div>
            ) : result.error && !matches ? (
                <div className="state-panel state-panel--inline state-panel--error" role="alert">
                    <strong className="state-title">{t("emisi.latestErrorTitle")}</strong>
                    <p className="state-meta">{t("emisi.latestErrorMeta")}</p>
                    <div className="state-actions">
                        <button type="button" className="btn" onClick={() => setReload((value) => value + 1)}>{t("action.retry")}</button>
                    </div>
                </div>
            ) : !hasRates ? (
                <div className="state-panel state-panel--inline" role="status">
                    <strong className="state-title">{t("emisi.latestEmptyTitle")}</strong>
                    <p className="state-meta">{t("emisi.latestEmptyMeta")}</p>
                </div>
            ) : (
                <div className="pollutant-grid">
                    {ORDERED_POLLUTANTS.map(({ key: pollutant, label }) => {
                        const kgH = rates?.[pollutant];
                        const gMin = typeof kgH === "number" && Number.isFinite(kgH) ? (kgH * 1000) / 60 : null;
                        const kg = typeof kgH === "number" && Number.isFinite(kgH) ? kgH : null;
                        return (
                            <article
                                key={pollutant}
                                className={`poll-card${pollutant === "co2" ? " poll-card--headline" : ""}`}
                                style={{ "--pc": `var(--c-${pollutant})` } as CSSProperties}
                                aria-label={label}
                            >
                                <div className="poll-card-top">
                                    <span className="p-dot" aria-hidden="true" />
                                    <span className="p-name">{label}</span>
                                </div>
                                <div className="poll-value num">
                                    {gMin == null ? EMPTY_VALUE : formatG(gMin, lang)}
                                    <small>{t("unit.gmin")}</small>
                                </div>
                                <div className="poll-kg">
                                    <span>{t("unit.kgH")}</span>
                                    <strong className="num">{kg == null ? EMPTY_VALUE : formatKg(kg, lang)}</strong>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
