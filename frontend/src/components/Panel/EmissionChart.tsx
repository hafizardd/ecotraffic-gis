"use client";

import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchCameraEmissions } from "@/services/api";
import { EmissionUpdate } from "@/types";
import { ChartSkeleton } from "@/components/ui/Skeleton";
import { CHART_GRID_STROKE, CHART_TOOLTIP_CURSOR, CHART_TOOLTIP_LABEL_STYLE, CHART_TOOLTIP_STYLE, entranceProps, useChartEntrance } from "@/components/charts/theme";
import { useLanguage } from "@/context/LanguageContext";
import { EMPTY_VALUE, formatG, formatLocalizedNumber, formatTimeWib } from "@/i18n/format";

interface EmissionChartProps {
    cameraId: string | null;
    liveEmission: EmissionUpdate | null;
    unavailable?: boolean;
}

interface Co2Point {
    timestamp: string;
    co2: number;
}

const WINDOW_MS = 30 * 60 * 1000;

function toPoint(timestamp: string, co2: unknown): Co2Point | null {
    const value = Number(co2);
    if (!Number.isFinite(value)) return null;
    return { timestamp, co2: value };
}

function medianSampleMinutes(points: Co2Point[]): number | null {
    if (points.length < 2) return null;
    const times = points.map((point) => Date.parse(point.timestamp)).filter(Number.isFinite).sort((a, b) => a - b);
    if (times.length < 2) return null;
    const gaps = times.slice(1).map((time, index) => time - times[index]).filter((gap) => gap > 0).sort((a, b) => a - b);
    if (!gaps.length) return null;
    const median = gaps[Math.floor(gaps.length / 2)];
    return median > 0 ? median / 60000 : null;
}

export default function EmissionChart({ cameraId, liveEmission, unavailable = false }: EmissionChartProps) {
    const { t, lang } = useLanguage();
    const [rows, setRows] = useState<Co2Point[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [reloadToken, setReloadToken] = useState(0);
    const entrance = useChartEntrance(rows.length > 0);

    useEffect(() => {
        if (!cameraId) return;
        let active = true;
        const stateTimer = window.setTimeout(() => { if (active) { setLoading(true); setError(false); } }, 0);
        fetchCameraEmissions(cameraId, 50).then((res) => {
            if (!active) return;
            const points = res.emissions
                .map((row) => toPoint(row.timestamp, row.total_co2_g_per_min))
                .filter((point): point is Co2Point => point !== null)
                .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
            setRows(points);
            setError(false);
        }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; window.clearTimeout(stateTimer); };
    }, [cameraId, reloadToken]);

    useEffect(() => {
        if (!liveEmission) return;
        const point = toPoint(liveEmission.timestamp, liveEmission.total_co2_g_per_min);
        if (!point) return;
        const timer = window.setTimeout(() => setRows((previous) => (
            [...previous.filter((item) => item.timestamp !== point.timestamp), point]
                .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
                .slice(-50)
        )), 0);
        return () => window.clearTimeout(timer);
    }, [liveEmission]);

    const visibleData = useMemo(() => {
        if (!rows.length) return [];
        const latest = Math.max(...rows.map((point) => Date.parse(point.timestamp)).filter(Number.isFinite));
        if (!Number.isFinite(latest)) return rows;
        return rows.filter((point) => {
            const time = Date.parse(point.timestamp);
            return Number.isFinite(time) && time >= latest - WINDOW_MS && time <= latest;
        });
    }, [rows]);

    const values = visibleData.map((point) => point.co2);
    const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const peak = values.length ? Math.max(...values) : null;
    const sampleMinutes = medianSampleMinutes(visibleData);
    const metaText = sampleMinutes != null
        ? t("live.roll.meta", { n: formatLocalizedNumber(sampleMinutes, lang, 1) })
        : t("live.roll.metaUnknown");
    const showError = error || (unavailable && !rows.length);
    const showLoading = loading && !showError;
    const showEmpty = !loading && !showError && !visibleData.length;
    const showChart = !loading && !showError && visibleData.length > 0;

    return (
        <section className="card" aria-label={t("live.roll.title")} aria-busy={showLoading}>
            <div className="card-head">
                <div className="card-head-main">
                    <span className="card-title">{t("live.roll.title")}</span>
                    <span className="card-meta">{metaText}</span>
                </div>
                {showChart && average != null && (
                    <div className="card-aside">
                        <span className="meta-plain">{t("live.roll.avg", { v: formatG(average, lang) })}</span>
                    </div>
                )}
            </div>
            <div className="card-body">
                {showError ? (
                    <div className="inline-empty inline-empty--error" role="status">
                        <strong>{t("live.roll.errorTitle")}</strong>
                        <span>{t("live.roll.errorMeta")}</span>
                        <button type="button" className="btn" onClick={() => setReloadToken((value) => value + 1)}>
                            {t("live.roll.retry")}
                        </button>
                    </div>
                ) : showLoading ? (
                    <div role="status" aria-label={t("live.roll.loading")}>
                        <ChartSkeleton bars={8} height={146} />
                    </div>
                ) : showEmpty ? (
                    <div className="inline-empty" role="status">
                        <strong>{t("live.roll.emptyTitle")}</strong>
                        <span>{t("live.roll.emptyMeta")}</span>
                    </div>
                ) : showChart ? (
                    <>
                        <div className="chart-wrap" role="img" aria-label={t("live.roll.aria")}>
                            <ResponsiveContainer width="100%" height={150} initialDimension={{ width: 300, height: 150 }}>
                                <AreaChart data={visibleData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 5" vertical={false} />
                                    <XAxis
                                        dataKey="timestamp"
                                        axisLine={false}
                                        tickLine={false}
                                        tickMargin={6}
                                        minTickGap={28}
                                        tick={{ fill: "var(--muted)", fontFamily: "var(--font-data)", fontSize: 9 }}
                                        tickFormatter={(value) => formatTimeWib(String(value), lang) ?? ""}
                                    />
                                    <YAxis
                                        width={44}
                                        axisLine={false}
                                        tickLine={false}
                                        tickMargin={4}
                                        tick={{ fill: "var(--muted)", fontFamily: "var(--font-data)", fontSize: 9 }}
                                        tickFormatter={(value) => formatLocalizedNumber(Number(value), lang, 0)}
                                    />
                                    <Tooltip
                                        cursor={CHART_TOOLTIP_CURSOR}
                                        contentStyle={CHART_TOOLTIP_STYLE}
                                        labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                                        labelFormatter={(value) => `${formatTimeWib(String(value), lang) ?? ""} WIB`}
                                        formatter={(value) => [`${formatG(Number(value), lang)} g/min`, "CO₂"]}
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="co2"
                                        name="CO₂"
                                        stroke="var(--c-co2)"
                                        strokeWidth={2}
                                        fill="var(--c-co2)"
                                        fillOpacity={0.09}
                                        dot={false}
                                        activeDot={{ r: 3 }}
                                        connectNulls={false}
                                        {...entranceProps(entrance.active)}
                                    />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                        <div className="chart-foot">
                            <span>{t("live.roll.footAvg", { v: average == null ? EMPTY_VALUE : formatG(average, lang) })}</span>
                            <span>{t("live.roll.footPeak", { v: peak == null ? EMPTY_VALUE : formatG(peak, lang) })}</span>
                        </div>
                    </>
                ) : null}
            </div>
        </section>
    );
}
