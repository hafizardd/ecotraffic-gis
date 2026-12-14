"use client";

import type { CSSProperties } from "react";
import { Car, Bike, Bus, Truck } from "lucide-react";
import { EmissionUpdate } from "@/types";
import Skeleton from "@/components/ui/Skeleton";
import { useLanguage } from "@/context/LanguageContext";
import { EMPTY_VALUE, formatLocalizedNumber } from "@/i18n/format";
import { finiteNumber, vehicleCounts } from "./emissionReading";

const VEHICLES = [
    { key: "car", labelKey: "veh.car", Icon: Car, color: "var(--v-car)", soft: "var(--v-car-soft)" },
    { key: "motorcycle", labelKey: "veh.motorcycle", Icon: Bike, color: "var(--v-motorcycle)", soft: "var(--v-motorcycle-soft)" },
    { key: "bus", labelKey: "veh.bus", Icon: Bus, color: "var(--v-bus)", soft: "var(--v-bus-soft)" },
    { key: "truck", labelKey: "veh.truck", Icon: Truck, color: "var(--v-truck)", soft: "var(--v-truck-soft)" },
] as const;

interface VehicleCountProps {
    emission: EmissionUpdate | null;
    unavailable?: boolean;
}

export default function VehicleCount({ emission, unavailable = false }: VehicleCountProps) {
    const { t, lang } = useLanguage();
    const counts = vehicleCounts(emission);
    const isInstant = emission?.source === "tracking" && !!emission.occupancy;
    const values = VEHICLES.map(({ key }) => counts?.[key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    const total = emission && values.length ? values.reduce((sum, value) => sum + value, 0) : null;

    return (
        <section className="card" aria-label={t("live.veh.title")} aria-busy={!emission && !unavailable}>
            <div className="card-head">
                <div className="card-head-main">
                    <span className="card-title">{t("live.veh.title")}</span>
                    <span className="card-meta">{t("live.veh.meta")}</span>
                </div>
                {total != null && (
                    <div className="card-aside">
                        <span className="meta-plain">{t("live.veh.count", { n: formatLocalizedNumber(total, lang, isInstant ? 0 : 1) })}</span>
                    </div>
                )}
            </div>
            <div className="card-body">
                {!emission && unavailable ? (
                    <div className="inline-empty" role="status">
                        <strong>{t("live.veh.emptyTitle")}</strong>
                        <span>{t("live.veh.emptyMeta")}</span>
                    </div>
                ) : !emission ? (
                    <div className="veh-grid">
                        {VEHICLES.map(({ key }) => (
                            <div key={key} className="veh-tile" style={{ "--vcolor": "var(--contour-strong)", "--vsoft": "var(--surface)" } as CSSProperties}>
                                <Skeleton height={22} width={22} radius={4} />
                                <div className="veh-value"><Skeleton height={22} width="55%" /></div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <>
                        <div className="veh-grid">
                            {VEHICLES.map(({ key, labelKey, Icon, color, soft }) => {
                                const raw = finiteNumber(counts?.[key]);
                                const display = raw == null
                                    ? EMPTY_VALUE
                                    : isInstant
                                        ? String(Math.round(raw))
                                        : formatLocalizedNumber(raw, lang, 1);
                                return (
                                    <div
                                        key={key}
                                        className={`veh-tile${raw === 0 ? " is-zero" : ""}`}
                                        style={{ "--vcolor": color, "--vsoft": soft } as CSSProperties}
                                    >
                                        <div className="veh-top">
                                            <span className="v-icon"><Icon aria-hidden="true" /></span>
                                            <span className="veh-name">{t(labelKey)}</span>
                                        </div>
                                        <div className="veh-value num">{display}</div>
                                    </div>
                                );
                            })}
                        </div>
                        <p className="veh-note">{t("live.veh.note")}</p>
                    </>
                )}
            </div>
        </section>
    );
}
