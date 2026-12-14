"use client";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { fetchEmissionHistory } from "@/services/api";
import useAnalyticsResource from "@/hooks/useAnalyticsResource";
import { historyWindow, type HistoryPeriod } from "@/utils/emissionAnalytics";
import { formatDateWib, formatLocalizedNumber, formatTimeWib, formatWindowRangeWib } from "@/i18n/format";
import EmissionBulkDelete from "./EmissionBulkDelete";
import EmissionExport from "./EmissionExport";
import HistoryPagination from "./HistoryPagination";
import { SkeletonRows } from "@/components/ui/Skeleton";
import type { AnalyticsQuery, EmissionHistoryRecord, VehicleRates } from "@/types";

const PERIODS: { value: Exclude<HistoryPeriod, "custom">; key: string }[] = [
    { value: "today", key: "history.today" },
    { value: "7d", key: "history.7d" },
    { value: "30d", key: "history.30d" },
];

const VEHICLES: { key: keyof VehicleRates; labelKey: string; color: string }[] = [
    { key: "car", labelKey: "veh.car", color: "var(--v-car)" },
    { key: "motorcycle", labelKey: "veh.motorcycle", color: "var(--v-motorcycle)" },
    { key: "bus", labelKey: "veh.bus", color: "var(--v-bus)" },
    { key: "truck", labelKey: "veh.truck", color: "var(--v-truck)" },
];

const finite = (value: number | null | undefined): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

function toLocalInput(value: string | null): string {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(+date) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function CompositionCell({ volume }: { volume: VehicleRates | null }) {
    const { t, lang } = useLanguage();
    if (!volume) return <td className="comp-cell">—</td>;
    const values = VEHICLES.map((vehicle) => finite(volume[vehicle.key]));
    const total = values.reduce<number>((sum, value) => sum + (value != null && value > 0 ? value : 0), 0);
    if (!values.some((value) => value != null)) return <td className="comp-cell">—</td>;
    const description = VEHICLES.map((vehicle, index) => `${t(vehicle.labelKey)} ${values[index] == null ? "—" : formatLocalizedNumber(values[index], lang, 1)}`).join(" · ");
    return (
        <td className="comp-cell">
            <div className="mini-stack" aria-hidden="true">
                {VEHICLES.map((vehicle, index) => {
                    const value = values[index];
                    return value != null && value > 0 && total > 0
                        ? <i key={vehicle.key} style={{ width: `${(value / total) * 100}%`, background: vehicle.color }} />
                        : null;
                })}
            </div>
            <span className="sr-only">{description}</span>
            <div className="comp-nums" title={description} aria-hidden="true">
                {values.map((value, index) => index === 0
                    ? <b key={VEHICLES[index].key}>{value == null ? "—" : formatLocalizedNumber(value, lang, 0)}</b>
                    : <span key={VEHICLES[index].key}>{value == null ? "—" : formatLocalizedNumber(value, lang, 0)}</span>)}
            </div>
        </td>
    );
}

function VktCell({ record }: { record: EmissionHistoryRecord }) {
    const { lang } = useLanguage();
    const vkt = record.detail.vkt_km_h;
    const total = vkt
        ? VEHICLES.reduce((sum, vehicle) => {
            const value = finite(vkt[vehicle.key]);
            return sum + (value ?? 0);
        }, 0)
        : null;
    const hasValue = vkt ? VEHICLES.some((vehicle) => finite(vkt[vehicle.key]) != null) : false;
    return <td className="num">{hasValue && total != null ? formatLocalizedNumber(total, lang, 1) : "—"}</td>;
}

export default function HistoryTable() {
    const { t, lang } = useLanguage();
    const [period, setPeriod] = useState<HistoryPeriod>("7d");
    const [anchor, setAnchor] = useState(() => Date.now());
    const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
    const [customOpen, setCustomOpen] = useState(false);
    const [fromText, setFromText] = useState("");
    const [toText, setToText] = useState("");
    const [rangeError, setRangeError] = useState<string | null>(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(8);
    const [order, setOrder] = useState<"asc" | "desc">("desc");
    const [reload, setReload] = useState(0);

    const applied = useMemo(() => {
        if (period === "custom" && customRange) return customRange;
        return historyWindow(period === "custom" ? "7d" : period, anchor);
    }, [period, customRange, anchor]);
    const query: AnalyticsQuery = useMemo(() => ({
        source_mode: "CSV_AND_LIVE", from: applied.from, to: applied.to,
    }), [applied.from, applied.to]);
    const resourceKey = `${JSON.stringify(query)}:${page}:${pageSize}:${order}:${reload}`;
    const load = useCallback((signal: AbortSignal) =>
        fetchEmissionHistory(query, { page, pageSize, sort: "period_start", order, signal }),
        [query, page, pageSize, order]);
    const { data, loading, error, key } = useAnalyticsResource(resourceKey, load);
    const view = key === resourceKey ? data : undefined;
    const totalPages = Math.max(1, Math.ceil((view?.total ?? 0) / pageSize));
    const currentPage = view ? Math.min(page, totalPages) : page;
    const canEdit = Boolean(view) && !loading && !error;

    function choosePeriod(next: Exclude<HistoryPeriod, "custom">) {
        setPeriod(next);
        setCustomOpen(false);
        setRangeError(null);
        setAnchor(new Date().getTime());
        setPage(1);
    }
    function toggleCustom() {
        if (!customOpen) {
            setFromText(customRange ? toLocalInput(customRange.from) : "");
            setToText(customRange ? toLocalInput(customRange.to) : "");
        }
        setRangeError(null);
        setCustomOpen((value) => !value);
    }
    function applyCustom(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const start = new Date(fromText);
        const end = new Date(toText);
        if (!fromText || !toText || !Number.isFinite(+start) || !Number.isFinite(+end) || start >= end || +end - +start > 31 * 86400000) {
            setRangeError(t("history.rangeError"));
            return;
        }
        setRangeError(null);
        setCustomOpen(false);
        setCustomRange({ from: start.toISOString(), to: end.toISOString() });
        setPeriod("custom");
        setPage(1);
    }
    function toggleOrder() {
        setOrder((value) => value === "asc" ? "desc" : "asc");
        setPage(1);
    }
    function handleDeleted() {
        setPage(1);
        setReload((value) => value + 1);
    }
    const rangeLabel = period === "custom" && customRange
        ? formatWindowRangeWib(customRange.from, customRange.to, lang)
        : t(`history.range.${period}`);

    return (
        <>
            <div className="toolbar history-toolbar" role="group" aria-label={t("history.periodAria")}>
                <span className="toolbar-label">{t("history.period")}</span>
                <div className="seg" role="group" aria-label={t("history.periodAria")}>
                    {PERIODS.map((item) => (
                        <button key={item.value} type="button" aria-pressed={period === item.value && !customOpen} onClick={() => choosePeriod(item.value)}>
                            {t(item.key)}
                        </button>
                    ))}
                    <button type="button" aria-pressed={period === "custom" || customOpen} onClick={toggleCustom}>
                        {t("history.custom")}
                    </button>
                </div>
                {period === "custom" && customRange && <span className="range-echo">{formatWindowRangeWib(customRange.from, customRange.to, lang)}</span>}
                <div className="toolbar-spacer" />
                <EmissionExport query={query} disabled={!canEdit} />
                <EmissionBulkDelete
                    query={query}
                    page={currentPage}
                    pageSize={pageSize}
                    totalPages={totalPages}
                    sort="period_start"
                    order={order}
                    onDeleted={handleDeleted}
                    disabled={!canEdit}
                />
            </div>
            {customOpen && (
                <form className="range-panel" onSubmit={applyCustom}>
                    <label className="range-field">
                        {t("history.from")}
                        <input type="datetime-local" name="from" required value={fromText} onChange={(event) => setFromText(event.target.value)} />
                    </label>
                    <label className="range-field">
                        {t("history.to")}
                        <input type="datetime-local" name="to" required value={toText} onChange={(event) => setToText(event.target.value)} />
                    </label>
                    <button type="submit" className="btn btn-primary">{t("history.apply")}</button>
                    {rangeError && <p className="form-error" role="alert">{rangeError}</p>}
                </form>
            )}

            <section className="card table-card" aria-label={t("history.tableAria")} aria-busy={loading}>
                <div className="card-head">
                    <div className="card-head-main">
                        <span className="card-title">{t("history.title")}</span>
                        <span className="card-meta">{t("history.unitNote")}</span>
                    </div>
                    <div className="card-aside"><span className="meta-plain">{period === "custom" ? t("history.range.custom") : rangeLabel}</span></div>
                </div>
                {loading && !view ? (
                    <div className="card-body" role="status" aria-label={t("history.loading")}>
                        <SkeletonRows rows={6} height={36} />
                    </div>
                ) : error && !view ? (
                    <div className="card-body">
                        <div className="state-panel state-panel--inline state-panel--error" role="alert">
                            <strong className="state-title">{t("history.errorTitle")}</strong>
                            <p className="state-meta">{t("history.errorMeta")}</p>
                            <div className="state-actions">
                                <button type="button" className="btn" onClick={() => setReload((value) => value + 1)}>{t("action.retry")}</button>
                            </div>
                        </div>
                    </div>
                ) : !view?.data.length ? (
                    <div className="card-body">
                        <div className="state-panel state-panel--inline" role="status">
                            <strong className="state-title">{t("history.emptyTitle")}</strong>
                            <p className="state-meta">{t("history.emptyMeta")}</p>
                            {period !== "30d" && (
                                <div className="state-actions">
                                    <button type="button" className="btn btn-primary" onClick={() => choosePeriod("30d")}>{t("history.expand30")}</button>
                                </div>
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="table-scroll">
                            <table className="data-table">
                                <caption className="sr-only">{t("history.caption")}</caption>
                                <thead>
                                    <tr>
                                        <th scope="col" aria-sort={order === "asc" ? "ascending" : "descending"}>
                                            <button type="button" className="sort-btn" aria-label={t("history.sortTime")} onClick={toggleOrder}>
                                                {t("table.time")}
                                                {order === "asc" ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
                                            </button>
                                        </th>
                                        <th scope="col"><span className="th-plain">{t("table.flow")}</span></th>
                                        <th scope="col"><span className="th-plain">{t("table.composition")}</span></th>
                                        <th scope="col" className="ta-r"><span className="th-plain">{t("table.vkt")}</span></th>
                                        <th scope="col" className="ta-r"><span className="th-plain">{t("table.co2")}</span></th>
                                        <th scope="col" className="ta-r"><span className="th-plain">{t("table.total")}</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {view.data.map((record) => {
                                        const flow = finite(record.total_vehicles_per_hour);
                                        const co2 = finite(record.emissions_kg_h?.co2);
                                        const total = finite(record.total_emissions_kg_h);
                                        const date = formatDateWib(record.period_start, lang);
                                        const time = formatTimeWib(record.period_start, lang);
                                        return (
                                            <tr key={record.id}>
                                                <td className="cell-time">
                                                    <strong>{date}</strong>
                                                    <span>{time ? `${time} WIB` : "—"}</span>
                                                </td>
                                                <td className="cell-flow">
                                                    <strong>{flow == null ? "—" : formatLocalizedNumber(flow, lang, 1)}</strong>
                                                    <span>{t("unit.vehH")}</span>
                                                </td>
                                                <CompositionCell volume={record.volume_per_hour} />
                                                <VktCell record={record} />
                                                <td className="num cell-strong">{co2 == null ? "—" : formatLocalizedNumber(co2, lang, 1)}</td>
                                                <td className="num">{total == null ? "—" : formatLocalizedNumber(total, lang, 1)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <HistoryPagination
                            displayedCount={view.data.length}
                            total={view.total}
                            pageSize={pageSize}
                            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
                            page={currentPage}
                            totalPages={totalPages}
                            onPageChange={setPage}
                            loading={loading}
                            hasData={Boolean(view)}
                        />
                    </>
                )}
            </section>
        </>
    );
}
