"use client";
import { useCallback, useState, type CSSProperties } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bike, Bus, Car, Truck } from "lucide-react";
import { useEmissionAnalytics } from "@/context/EmissionAnalyticsContext";
import { useLanguage } from "@/context/LanguageContext";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { fetchVehicleAnalytics } from "@/services/api";
import type { VehicleKey } from "@/types";
import { formatBucketLabel, formatChartTick, formatDateTimeWib, formatLocalizedNumber, formatSharePercent } from "@/i18n/format";
import SeriesToggles from "@/components/Analytics/SeriesToggles";
import Skeleton, { ChartSkeleton } from "@/components/ui/Skeleton";
import { CHART_GRID_STROKE, CHART_TOOLTIP_LABEL_STYLE, CHART_TOOLTIP_STYLE, entranceProps, useChartEntrance } from "@/components/charts/theme";
import AnalyticsFilters from "../Analytics/AnalyticsFilters";

const VEHICLES: { key: VehicleKey; rateKey: `${VehicleKey}_veh_h`; labelKey: string; Icon: typeof Car; color: string; soft: string }[] = [
    { key: "car", rateKey: "car_veh_h", labelKey: "veh.car", Icon: Car, color: "var(--v-car)", soft: "var(--v-car-soft)" },
    { key: "motorcycle", rateKey: "motorcycle_veh_h", labelKey: "veh.motorcycle", Icon: Bike, color: "var(--v-motorcycle)", soft: "var(--v-motorcycle-soft)" },
    { key: "bus", rateKey: "bus_veh_h", labelKey: "veh.bus", Icon: Bus, color: "var(--v-bus)", soft: "var(--v-bus-soft)" },
    { key: "truck", rateKey: "truck_veh_h", labelKey: "veh.truck", Icon: Truck, color: "var(--v-truck)", soft: "var(--v-truck-soft)" },
];

const finite = (value: number | null | undefined): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

export default function KendaraanPage() {
    const { query } = useEmissionAnalytics();
    const { t, lang } = useLanguage();
    const [reload, setReload] = useState(0);
    const [hidden, setHidden] = useState<Set<VehicleKey>>(() => new Set());
    const load = useCallback((signal: AbortSignal) => fetchVehicleAnalytics(query, signal), [query]);
    const { data, loading, error } = useAnalyticsResource(`${JSON.stringify(query)}:${reload}`, load);
    const resolving = loading && !data;
    const total = finite(data?.total_vehicles_per_hour);
    const totalVkt = finite(data?.total_vkt_km_h);
    const hasData = Boolean(data && (total != null || totalVkt != null || data.series.length > 0 || data.sample_count > 0));
    const hasFlow = total != null && total > 0;
    const rangeFrom = query.from ?? data?.from ?? null;
    const rangeTo = query.to ?? data?.to ?? null;
    const visible = VEHICLES.filter((vehicle) => !hidden.has(vehicle.key));
    const entrance = useChartEntrance(Boolean(data?.series.length && visible.length));

    const compositionByKey = new Map((data?.composition ?? []).map((slice) => [slice.key, slice]));
    const classes = VEHICLES.map((vehicle) => {
        const flow = finite(data?.totals[vehicle.key]) ?? finite(compositionByKey.get(vehicle.key)?.vehicles_per_hour);
        const vkt = finite(data?.vkt[vehicle.key]);
        const share = hasFlow && flow != null ? flow / (total as number) : finite(compositionByKey.get(vehicle.key)?.share);
        return { ...vehicle, flow, vkt, share };
    });
    const donutSlices = hasFlow
        ? classes.filter((item): item is typeof item & { flow: number } => item.flow != null && item.flow > 0)
        : [];
    const donutTotal = donutSlices.reduce((sum, item) => sum + item.flow, 0);
    const circumference = 2 * Math.PI * 56;
    const donutSegments = donutSlices.map((item, index) => {
        const length = donutTotal > 0 ? (item.flow / donutTotal) * circumference : 0;
        const offset = donutSlices.slice(0, index).reduce((sum, previous) => (
            sum + (donutTotal > 0 ? (previous.flow / donutTotal) * circumference : 0)
        ), 0);
        return { key: item.key, color: item.color, length, offset };
    });

    function toggle(key: VehicleKey) {
        setHidden((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
        });
    }
    const retry = () => setReload((value) => value + 1);

    return (
        <div className="analytics-scroll">
            <div className="page-intro">
                <div className="title-block">
                    <span className="eyebrow">{t("view.kendaraan.eyebrow")}</span>
                    <h1>{t("view.kendaraan.title")}</h1>
                    <p className="page-meta">{t("veh.meta")}</p>
                </div>
            </div>
            <AnalyticsFilters ariaLabelKey="range.ariaVeh" />

            {resolving ? (
                <div className="section-stack" aria-busy="true" aria-label={t("veh.loading")}>
                    <div className="kpi-band">
                        {[0, 1].map((index) => <div className="kpi-hero" key={index}><Skeleton height={12} width="34%" /><div className="mt-3"><Skeleton height={32} width="48%" /></div></div>)}
                    </div>
                    <div className="veh-kpi-grid">
                        {VEHICLES.map((vehicle) => <div className="veh-kpi" key={vehicle.key}><Skeleton height={24} width={24} radius={4} /><div className="mt-3"><Skeleton height={21} width="56%" /></div></div>)}
                    </div>
                    <div className="two-col">
                        {[0, 1].map((index) => <div className="card" key={index}><div className="card-body"><ChartSkeleton bars={6} height={180} /></div></div>)}
                    </div>
                </div>
            ) : error && !data ? (
                <div className="state-panel state-panel--error" role="alert">
                    <strong className="state-title">{t("veh.errorTitle")}</strong>
                    <p className="state-meta">{t("veh.errorMeta")}</p>
                    <div className="state-actions"><button type="button" className="btn" onClick={retry}>{t("action.retry")}</button></div>
                </div>
            ) : !hasData ? (
                <div className="state-panel" role="status">
                    <strong className="state-title">{t("veh.emptyTitle")}</strong>
                    <p className="state-meta">{t("veh.emptyMeta")}</p>
                </div>
            ) : (
                <div className="section-stack">
                    <div className="kpi-band" role="group" aria-label={t("veh.kpi.aria")}>
                        <div className="kpi-hero">
                            <div className="kpi-top"><span className="kpi-label">{t("veh.totalFlow")}</span></div>
                            <div className="kpi-value num">
                                <span>{total == null ? "—" : formatLocalizedNumber(total, lang, 1)}</span>
                                <small>{t("unit.vehH")}</small>
                            </div>
                        </div>
                        <div className="kpi-hero">
                            <div className="kpi-top"><span className="kpi-label">{t("veh.totalVkt")}</span></div>
                            <div className="kpi-value num">
                                <span>{totalVkt == null ? "—" : formatLocalizedNumber(totalVkt, lang, 1)}</span>
                                <small>{t("unit.kmH")}</small>
                            </div>
                        </div>
                    </div>

                    <div className="veh-kpi-grid">
                        {classes.map((item) => (
                            <article key={item.key} className="veh-kpi" style={{ "--vcolor": item.color, "--vsoft": item.soft } as CSSProperties}>
                                <div className="vk-top">
                                    <span className="v-icon"><item.Icon aria-hidden="true" /></span>
                                    <span className="vk-name">{t(item.labelKey)}</span>
                                    <span className="vk-share">{formatSharePercent(item.share, lang)}</span>
                                </div>
                                <div className="vk-flow num">
                                    {item.flow == null ? "—" : formatLocalizedNumber(item.flow, lang, 1)}
                                    <small>{t("unit.vehH")}</small>
                                </div>
                                <div className="vk-vkt">
                                    <span>{t("veh.vkt")}</span>
                                    <strong>{item.vkt == null ? "—" : `${formatLocalizedNumber(item.vkt, lang, 1)} ${t("unit.kmH")}`}</strong>
                                </div>
                            </article>
                        ))}
                    </div>

                    <div className="two-col">
                        <section className="card" aria-label={t("veh.compTitle")} aria-busy={loading}>
                            <div className="card-head">
                                <div className="card-head-main">
                                    <span className="card-title">{t("veh.compTitle")}</span>
                                    <span className="card-meta">{t("veh.compMeta")}</span>
                                </div>
                                <div className="card-aside"><span className="meta-plain">{t("unit.vehH")}</span></div>
                            </div>
                            <div className="card-body">
                                {!hasFlow || !classes.some((item) => item.flow != null && item.flow > 0) ? (
                                    <div className="inline-empty" role="status"><span>{t("veh.emptyTitle")}</span></div>
                                ) : (
                                    <>
                                        <div className="veh-legend" aria-hidden="true">
                                            {VEHICLES.map((vehicle) => (
                                                <span key={vehicle.key} style={{ "--vcolor": vehicle.color } as CSSProperties}>
                                                    <i aria-hidden="true" />{t(vehicle.labelKey)}
                                                </span>
                                            ))}
                                        </div>
                                        <div className="composition-bar" role="img" aria-label={t("veh.compBarAria")}>
                                            {classes.map((item) => item.flow != null && item.flow > 0 ? (
                                                <i
                                                    key={item.key}
                                                    style={{ width: `${(item.flow / (total as number)) * 100}%`, background: item.color }}
                                                    title={`${t(item.labelKey)} · ${formatLocalizedNumber(item.flow, lang, 1)} ${t("unit.vehH")}`}
                                                />
                                            ) : null)}
                                        </div>
                                        <div className="comp-list">
                                            {classes.map((item) => (
                                                <div className="comp-row" key={item.key}>
                                                    <span className="p-dot" style={{ "--pc": item.color } as CSSProperties} aria-hidden="true" />
                                                    <span className="comp-name">{t(item.labelKey)}</span>
                                                    <span className="comp-kg">{item.flow == null ? "—" : formatLocalizedNumber(item.flow, lang, 1)}</span>
                                                    <span className="comp-share">{formatSharePercent(item.share, lang)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </>
                                )}
                            </div>
                        </section>

                        <section className="card" aria-label={t("veh.shareTitle")} aria-busy={loading}>
                            <div className="card-head">
                                <div className="card-head-main">
                                    <span className="card-title">{t("veh.shareTitle")}</span>
                                    <span className="card-meta">{t("veh.shareMeta")}</span>
                                </div>
                            </div>
                            <div className="card-body">
                                {!hasFlow || !donutSlices.length ? (
                                    <div className="inline-empty" role="status"><span>{t("veh.emptyTitle")}</span></div>
                                ) : (
                                    <div className="donut-wrap">
                                        <svg className="donut-svg" viewBox="0 0 168 168" role="img" aria-label={t("veh.shareAria")}>
                                            <circle cx="84" cy="84" r="56" fill="none" stroke="var(--surface-sunken)" strokeWidth="15" />
                                            <g transform="rotate(-90 84 84)">
                                                {donutSegments.map((segment) => (
                                                    <circle
                                                        key={segment.key}
                                                        cx="84"
                                                        cy="84"
                                                        r="56"
                                                        fill="none"
                                                        stroke={segment.color}
                                                        strokeWidth="15"
                                                        strokeDasharray={`${Math.max(segment.length - 2, 0)} ${circumference}`}
                                                        strokeDashoffset={-segment.offset}
                                                    />
                                                ))}
                                            </g>
                                            <text x="84" y="82" textAnchor="middle" className="donut-center">{total == null ? "—" : formatLocalizedNumber(total, lang, 0)}</text>
                                            <text x="84" y="95" textAnchor="middle" className="donut-center-sub">{t("unit.vehH")}</text>
                                        </svg>
                                        <div className="donut-legend">
                                            {classes.map((item) => (
                                                <div className="donut-row" key={item.key}>
                                                    <span className="d-dot" style={{ "--pc": item.color } as CSSProperties} aria-hidden="true" />
                                                    <span className="d-name">{t(item.labelKey)}</span>
                                                    <span className="d-share">{formatSharePercent(item.share, lang)}</span>
                                                    <span className="d-flow">{item.flow == null ? "—" : formatLocalizedNumber(item.flow, lang, 0)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </section>
                    </div>

                    <section className="card" aria-label={t("veh.hourlyTitle")} aria-busy={loading}>
                        <div className="card-head">
                            <div className="card-head-main">
                                <span className="card-title">{t("veh.hourlyTitle")}</span>
                                <span className="card-meta">{t("veh.hourlyMeta")}</span>
                            </div>
                            <div className="card-aside"><span className="meta-plain">{data?.bucket ? formatBucketLabel(data.bucket, lang) : ""}</span></div>
                        </div>
                        <div className="chart-toolbar-row">
                            <SeriesToggles
                                items={VEHICLES.map((vehicle) => ({ key: vehicle.key, label: t(vehicle.labelKey), color: vehicle.color }))}
                                active={new Set(visible.map((vehicle) => vehicle.key))}
                                onToggle={(key) => toggle(key as VehicleKey)}
                                label={t("veh.legend")}
                            />
                        </div>
                        <div className="chart-body">
                            {!data?.series.length ? (
                                <div className="state-panel state-panel--inline" role="status">
                                    <strong className="state-title">{t("veh.hourlyEmptyTitle")}</strong>
                                    <p className="state-meta">{t("veh.hourlyEmptyMeta")}</p>
                                </div>
                            ) : !visible.length ? (
                                <div className="chart-empty-note">{t("veh.hourlyNone")}</div>
                            ) : (
                                <div
                                    className="analytics-chart"
                                    role="img"
                                    aria-label={t("veh.hourlyAria", { list: visible.map((vehicle) => t(vehicle.labelKey)).join(", ") })}
                                >
                                    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 800, height: 316 }}>
                                        <BarChart data={data.series} margin={{ top: 20, right: 20, bottom: 12, left: 8 }} accessibilityLayer>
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
                                                width={56}
                                                axisLine={false}
                                                tickLine={false}
                                                tick={{ fill: "var(--muted)", fontFamily: "var(--font-data)", fontSize: 9 }}
                                                tickFormatter={(value: number) => formatLocalizedNumber(value, lang, 0)}
                                            />
                                            <Tooltip
                                                cursor={{ fill: "var(--selection-soft)" }}
                                                contentStyle={CHART_TOOLTIP_STYLE}
                                                labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                                                labelFormatter={(value) => formatDateTimeWib(String(value), lang)}
                                                formatter={(value, name) => [
                                                    typeof value === "number" ? `${formatLocalizedNumber(value, lang, 1)} ${t("unit.vehH")}` : "—",
                                                    String(name),
                                                ]}
                                            />
                                            {visible.map((vehicle, index) => (
                                                <Bar
                                                    key={vehicle.key}
                                                    dataKey={vehicle.rateKey}
                                                    name={t(vehicle.labelKey)}
                                                    stackId="classes"
                                                    fill={vehicle.color}
                                                    stroke="var(--surface)"
                                                    strokeWidth={1}
                                                    {...entranceProps(entrance.active, index)}
                                                />
                                            ))}
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                        <div className="card-body" style={{ paddingTop: 0 }}>
                            <p className="method-note">{t("veh.method")}</p>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}
