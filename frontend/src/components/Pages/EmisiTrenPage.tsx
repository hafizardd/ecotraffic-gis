"use client";
import { useCallback, useState, type CSSProperties } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EMISSION_DEFINITIONS } from "@/constants/emissions";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { fetchEmissionTrend, fetchPollutantComposition } from "@/services/api";
import type { EmissionTrendPoint, PollutantKey } from "@/types";
import { buildPeakSummary, needsLogScale } from "@/utils/emissionAnalytics";
import {
    EMPTY_VALUE, formatBucketLabel, formatChartTick, formatDateWib, formatDateTimeWib, formatG, formatKg,
    formatLocalizedNumber, formatSharePercent, formatSignedPercent, formatTimeWib, formatWindowRangeWib,
} from "@/i18n/format";
import AnalyticsFilters from "../Analytics/AnalyticsFilters";
import RealtimePollutants from "../Analytics/RealtimePollutants";
import AnalyticsMeasureBand from "@/components/Analytics/AnalyticsMeasureBand";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import { ChartSkeleton } from "@/components/ui/Skeleton";
import { CHART_GRID_STROKE, CHART_TOOLTIP_CURSOR, CHART_TOOLTIP_LABEL_STYLE, CHART_TOOLTIP_STYLE, entranceProps, useChartEntrance } from "@/components/charts/theme";

const ALL_KEYS = EMISSION_DEFINITIONS.map((p) => p.key);
const PRESETS: Record<string, PollutantKey[]> = {
    main: ["co", "nox", "tsp", "hc"],
    ghg: ["co2", "ch4", "n2o"],
    all: [...ALL_KEYS],
};
const COMPOSITION_ORDER: PollutantKey[] = ["co2", "co", "nox", "tsp", "so2", "hc", "ch4", "n2o"];
const ORDERED_POLLUTANTS = [...EMISSION_DEFINITIONS].sort(
    (a, b) => COMPOSITION_ORDER.indexOf(a.key) - COMPOSITION_ORDER.indexOf(b.key),
);

function trendValue(point: EmissionTrendPoint | undefined, key: PollutantKey): number | null {
    if (!point) return null;
    return point[`${key}_kg_h`];
}

export default function EmisiTrenPage() {
    const { filter, query } = useEmissionAnalytics();
    const { t, lang } = useLanguage();
    const [selected, setSelected] = useState<PollutantKey[]>([...PRESETS.main]);
    const [reload, setReload] = useState(0);
    const load = useCallback(async (signal: AbortSignal) => {
        const [trend, composition] = await Promise.all([
            fetchEmissionTrend(query, signal), fetchPollutantComposition(query, signal),
        ]);
        return { trend, composition };
    }, [query]);
    const { data, loading, error } = useAnalyticsResource(`${JSON.stringify(query)}:${reload}`, load);
    const resolving = loading && !data;
    const trendData = data?.trend.data ?? [];
    const hasTrend = trendData.length > 0;
    const compositionData = data?.composition.data ?? [];
    const compositionByKey = new Map(compositionData.map((item) => [item.key, item.kg_h]));
    const totalMass = COMPOSITION_ORDER.reduce((sum, key) => {
        const value = compositionByKey.get(key);
        return typeof value === "number" && Number.isFinite(value) && value > 0 ? sum + value : sum;
    }, 0);
    const hasComposition = totalMass > 0;
    const summary = buildPeakSummary(trendData, data?.trend.bucket);
    const latestPoint = trendData.at(-1);
    const series = EMISSION_DEFINITIONS.filter((item) => selected.includes(item.key));
    const selectedSet = new Set<string>(selected);
    const useLog = needsLogScale(series.map((item) => trendValue(latestPoint, item.key)));
    const rangeFrom = query.from ?? data?.trend.from ?? null;
    const rangeTo = query.to ?? data?.trend.to ?? null;
    const windowLabel = filter.from && filter.to
        ? formatWindowRangeWib(filter.from, filter.to, lang)
        : t(`range.window.${filter.timeRange}`);
    const sampleTotal = trendData.reduce((sum, point) => sum + (Number.isFinite(point.sample_count) ? point.sample_count : 0), 0);
    const estimatedTotal = trendData.reduce((sum, point) => sum + (Number.isFinite(point.estimated_sample_count) ? point.estimated_sample_count : 0), 0);
    const chartData = useLog
        ? trendData.map((point) => {
            const next: Record<string, string | number | null> = { timestamp: point.timestamp };
            for (const item of series) {
                const field = `${item.key}_kg_h`;
                const value = trendValue(point, item.key);
                next[field] = value != null && value > 0 ? value : null;
            }
            return next;
        })
        : trendData;
    const positiveValues = useLog
        ? trendData.flatMap((point) => series.map((item) => trendValue(point, item.key)))
            .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
        : [];
    const logDomain: [number, number] = positiveValues.length
        ? [10 ** Math.floor(Math.log10(Math.min(...positiveValues))), 10 ** Math.max(1, Math.ceil(Math.log10(Math.max(...positiveValues))))]
        : [0.01, 10000];
    const logTicks = useLog
        ? (() => {
            const low = Math.log10(logDomain[0]);
            const high = Math.log10(logDomain[1]);
            const step = Math.max(1, Math.ceil((high - low) / 4));
            const ticks: number[] = [];
            for (let exp = low; exp <= high; exp += step) ticks.push(10 ** exp);
            return ticks;
        })()
        : undefined;
    const entrance = useChartEntrance(hasTrend && series.length > 0);
    const peakMax = summary ? Math.max(...summary.bars.map((bar) => bar.value), 0) : 0;
    const peakBarLabel = (timestamp: string): string => {
        if (!summary) return EMPTY_VALUE;
        const firstDate = formatDateWib(summary.bars[0].timestamp, lang, false);
        const lastDate = formatDateWib(summary.bars.at(-1)?.timestamp, lang, false);
        const time = formatTimeWib(timestamp, lang) ?? EMPTY_VALUE;
        return firstDate === lastDate ? time : `${formatDateWib(timestamp, lang, false)} ${time}`;
    };
    const co2Value = compositionByKey.get("co2");
    const co2Share = hasComposition && typeof co2Value === "number" && co2Value > 0 ? co2Value / totalMass : null;

    function toggle(key: PollutantKey) {
        setSelected((values) => values.includes(key) ? values.filter((value) => value !== key) : [...values, key]);
    }
    function selectPreset(name: keyof typeof PRESETS) { setSelected([...PRESETS[name]]); }
    function presetActive(name: keyof typeof PRESETS) {
        const preset = PRESETS[name];
        return preset.length === selected.length && preset.every((key) => selected.includes(key));
    }
    const retry = () => setReload((value) => value + 1);

    return (
        <div className="analytics-scroll">
            <div className="page-intro">
                <div className="title-block">
                    <span className="eyebrow">{t("view.emisi.eyebrow")}</span>
                    <h1>{t("view.emisi.title")}</h1>
                    <p className="page-meta">{t("emisi.meta")}</p>
                </div>
            </div>
            <AnalyticsFilters ariaLabelKey="range.aria" />
            <div className="section-stack">
                <RealtimePollutants />

                <section className="card" aria-label={t("emisi.trend.aria")} aria-busy={loading}>
                    <div className="card-head">
                        <div className="card-head-main">
                            <span className="card-title">{t("emisi.trend.title")}</span>
                            <span className="card-meta">{t("emisi.trend.meta")}</span>
                        </div>
                        <div className="card-aside">
                            {useLog && <span className="meta-plain">{t("emisi.trend.log")}</span>}
                            <span className="meta-plain">{windowLabel}</span>
                        </div>
                    </div>
                    <div className="chart-toolbar-row">
                        <div className="seg" role="group" aria-label={t("emisi.trend.presets.aria")}>
                            {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((name) => (
                                <button key={name} type="button" aria-pressed={presetActive(name)} onClick={() => selectPreset(name)}>
                                    {t(`emisi.preset.${name}`)}
                                </button>
                            ))}
                        </div>
                        <div className="toolbar-spacer" />
                        <SeriesToggles
                            items={ORDERED_POLLUTANTS.map((p) => ({ key: p.key, label: p.label, color: `var(--c-${p.key})` }))}
                            active={selectedSet}
                            onToggle={(key) => toggle(key as PollutantKey)}
                            label={t("emisi.series.aria")}
                        />
                    </div>
                    <div className="chart-body">
                        {resolving ? (
                            <ChartSkeleton bars={10} height={316} />
                        ) : !data && error ? (
                            <div className="state-panel state-panel--inline state-panel--error" role="alert">
                                <strong className="state-title">{t("emisi.trend.errorTitle")}</strong>
                                <p className="state-meta">{error}</p>
                                <div className="state-actions"><button type="button" className="btn" onClick={retry}>{t("action.retry")}</button></div>
                            </div>
                        ) : !hasTrend ? (
                            <div className="state-panel state-panel--inline" role="status">
                                <strong className="state-title">{t("emisi.trend.emptyTitle")}</strong>
                                <p className="state-meta">{t("emisi.trend.emptyMeta")}</p>
                            </div>
                        ) : !series.length ? (
                            <div className="chart-empty-note">{t("emisi.trend.none")}</div>
                        ) : (
                            <div
                                className="analytics-chart analytics-chart--tall"
                                role="img"
                                aria-label={t("emisi.trend.ariaChart", { list: series.map((item) => item.label).join(", ") })}
                            >
                                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 800, height: 340 }}>
                                    <LineChart data={chartData} margin={{ top: 20, right: 20, bottom: 12, left: 8 }} accessibilityLayer>
                                        <CartesianGrid strokeDasharray="2 5" stroke={CHART_GRID_STROKE} vertical={false} />
                                        <XAxis
                                            dataKey="timestamp"
                                            tickFormatter={(value: string) => formatChartTick(value, lang, rangeFrom, rangeTo)}
                                            minTickGap={45}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: "var(--muted)", fontFamily: "var(--font-data)", fontSize: 9 }}
                                        />
                                        <YAxis
                                            width={64}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: "var(--muted)", fontFamily: "var(--font-data)", fontSize: 9 }}
                                            scale={useLog ? "log" : "linear"}
                                            domain={useLog ? logDomain : [0, "auto"]}
                                            allowDataOverflow={useLog}
                                            ticks={logTicks}
                                            tickFormatter={(value: number) => useLog ? formatLocalizedNumber(value, lang, value < 1 ? 2 : 0) : formatG(value, lang)}
                                        />
                                        <Tooltip
                                            cursor={CHART_TOOLTIP_CURSOR}
                                            contentStyle={CHART_TOOLTIP_STYLE}
                                            labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                                            labelFormatter={(value) => formatDateTimeWib(String(value), lang)}
                                            formatter={(value, name) => [
                                                typeof value === "number" ? `${formatKg(value, lang)} ${t("unit.kgH")}` : EMPTY_VALUE,
                                                String(name),
                                            ]}
                                        />
                                        {series.map((item, index) => (
                                            <Line
                                                key={item.key}
                                                dataKey={`${item.key}_kg_h`}
                                                name={item.label}
                                                stroke={`var(--c-${item.key})`}
                                                strokeWidth={2}
                                                dot={false}
                                                activeDot={{ r: 3 }}
                                                connectNulls={false}
                                                {...entranceProps(entrance.active, index)}
                                            />
                                        ))}
                                    </LineChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>
                    <AnalyticsMeasureBand
                        label={t("emisi.trend.title")}
                        items={[
                            { label: t("measure.resolution"), value: data?.trend.bucket ? formatBucketLabel(data.trend.bucket, lang) : EMPTY_VALUE },
                            { label: t("measure.points"), value: data ? formatLocalizedNumber(trendData.length, lang, 0) : EMPTY_VALUE },
                            { label: t("measure.samples"), value: data ? formatLocalizedNumber(sampleTotal, lang, 0) : EMPTY_VALUE },
                            { label: t("measure.estimated"), value: data ? formatLocalizedNumber(estimatedTotal, lang, 0) : EMPTY_VALUE },
                        ]}
                    />
                </section>

                <div className="two-col">
                    <section className="card" aria-label={t("emisi.comp.title")} aria-busy={loading}>
                        <div className="card-head">
                            <div className="card-head-main">
                                <span className="card-title">{t("emisi.comp.title")}</span>
                                <span className="card-meta">{t("emisi.comp.meta")}</span>
                            </div>
                            <div className="card-aside"><span className="meta-plain">{t("unit.kgH")}</span></div>
                        </div>
                        <div className="card-body">
                            {resolving ? (
                                <div className="grid gap-2.5" aria-hidden="true">
                                    <ChartSkeleton bars={6} height={14} />
                                    <ChartSkeleton bars={6} height={110} />
                                </div>
                            ) : !data && error ? (
                                <div className="state-panel state-panel--inline state-panel--error" role="alert">
                                    <strong className="state-title">{t("emisi.comp.errorTitle")}</strong>
                                    <p className="state-meta">{error}</p>
                                    <div className="state-actions"><button type="button" className="btn" onClick={retry}>{t("action.retry")}</button></div>
                                </div>
                            ) : !hasComposition ? (
                                <div className="state-panel state-panel--inline" role="status">
                                    <strong className="state-title">{t("emisi.comp.emptyTitle")}</strong>
                                    <p className="state-meta">{t("emisi.comp.emptyMeta")}</p>
                                </div>
                            ) : (
                                <>
                                    <div className="composition-bar" role="img" aria-label={t("emisi.comp.barAria")}>
                                        {COMPOSITION_ORDER.map((key) => {
                                            const value = compositionByKey.get(key);
                                            if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
                                            const def = EMISSION_DEFINITIONS.find((item) => item.key === key);
                                            return (
                                                <i
                                                    key={key}
                                                    style={{ width: `${(value / totalMass) * 100}%`, background: `var(--c-${key})` }}
                                                    title={`${def?.label ?? key} · ${formatKg(value, lang)} ${t("unit.kgH")}`}
                                                />
                                            );
                                        })}
                                    </div>
                                    <div className="comp-list">
                                        {COMPOSITION_ORDER.map((key) => {
                                            const def = EMISSION_DEFINITIONS.find((item) => item.key === key);
                                            const value = compositionByKey.get(key);
                                            const numeric = typeof value === "number" && Number.isFinite(value) ? value : null;
                                            return (
                                                <div className="comp-row" key={key}>
                                                    <span className="p-dot" style={{ "--pc": `var(--c-${key})` } as CSSProperties} aria-hidden="true" />
                                                    <span className="comp-name">{def?.label ?? key}</span>
                                                    <span className="comp-kg">{numeric == null ? EMPTY_VALUE : formatKg(numeric, lang)}</span>
                                                    <span className="comp-share">{numeric == null || numeric <= 0 ? EMPTY_VALUE : formatSharePercent(numeric / totalMass, lang)}</span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <p className="comp-note">
                                        {co2Share == null ? t("emisi.comp.note") : t("emisi.comp.noteCo2", { share: formatSharePercent(co2Share, lang) })}
                                    </p>
                                </>
                            )}
                        </div>
                    </section>

                    <section className="card" aria-label={t("emisi.peak.title")} aria-busy={loading}>
                        <div className="card-head">
                            <div className="card-head-main">
                                <span className="card-title">{t("emisi.peak.title")}</span>
                                <span className="card-meta">{t("emisi.peak.meta")}</span>
                            </div>
                        </div>
                        <div className="card-body">
                            {resolving ? (
                                <ChartSkeleton bars={8} height={150} />
                            ) : !data && error ? (
                                <div className="state-panel state-panel--inline state-panel--error" role="alert">
                                    <strong className="state-title">{t("emisi.trend.errorTitle")}</strong>
                                    <p className="state-meta">{error}</p>
                                    <div className="state-actions"><button type="button" className="btn" onClick={retry}>{t("action.retry")}</button></div>
                                </div>
                            ) : !summary ? (
                                <div className="state-panel state-panel--inline" role="status">
                                    <strong className="state-title">{t("emisi.peak.emptyTitle")}</strong>
                                    <p className="state-meta">{t("emisi.peak.emptyMeta")}</p>
                                </div>
                            ) : (
                                <>
                                    <div className="peak-hero">
                                        <div className="peak-window">
                                            <small>{t("emisi.peak.windowLabel")}</small>
                                            <span>{formatWindowRangeWib(summary.windowStart, summary.windowEnd, lang)}</span>
                                        </div>
                                        <div className="peak-value">
                                            <span className="num">{formatKg(summary.peakValue, lang)}</span>
                                            <small>{t("emisi.peak.unit")}</small>
                                            {summary.deltaPercent != null && (
                                                <span className="peak-delta">{t("emisi.peak.delta", { v: formatSignedPercent(summary.deltaPercent, lang) })}</span>
                                            )}
                                        </div>
                                    </div>
                                    {summary.bars.length >= 2 && (
                                        <>
                                            <div
                                                className="peak-bars"
                                                role="img"
                                                aria-label={t("emisi.peak.barsAria", { t: formatDateTimeWib(summary.peakTimestamp, lang) })}
                                            >
                                                {summary.bars.map((bar) => (
                                                    <i
                                                        key={bar.timestamp}
                                                        className={bar.isPeak ? "is-peak" : undefined}
                                                        style={{ height: `${Math.max(8, peakMax > 0 ? (bar.value / peakMax) * 42 : 8)}px` }}
                                                        title={`${formatDateTimeWib(bar.timestamp, lang)} · ${formatKg(bar.value, lang)} ${t("unit.kgH")}`}
                                                    />
                                                ))}
                                            </div>
                                            <div className="peak-axis" aria-hidden="true">
                                                <span>{peakBarLabel(summary.bars[0].timestamp)}</span>
                                                {summary.bars.length >= 3 && <span>{peakBarLabel(summary.bars[Math.floor(summary.bars.length / 2)].timestamp)}</span>}
                                                <span>{peakBarLabel(summary.bars.at(-1)?.timestamp ?? summary.bars[summary.bars.length - 1].timestamp)}</span>
                                            </div>
                                        </>
                                    )}
                                    <div className="peak-foot">{t("emisi.peak.caption")}</div>
                                </>
                            )}
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );
}
