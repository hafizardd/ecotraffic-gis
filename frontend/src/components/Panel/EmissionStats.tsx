"use client"

import type { CSSProperties } from "react";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { EMISSION_DEFINITIONS } from "@/constants/emissions";
import Skeleton from "@/components/ui/Skeleton";
import { useLanguage } from "@/context/LanguageContext";
import { EMPTY_VALUE, formatG, formatKg } from "@/i18n/format";
import { emissionReading, finiteNumber } from "./emissionReading";

interface EmissionStatsProps {
    cameraId: string | null;
}

export default function EmissionStats({ cameraId }: EmissionStatsProps) {
    const { emissionMap, connectionStatus } = useEmissionsContext();
    const { t, lang } = useLanguage();
    const liveEmission = (cameraId ? emissionMap.get(cameraId) : null)
        ?? emissionMap.values().next().value
        ?? null;

    const co2 = EMISSION_DEFINITIONS.find(({ key }) => key === "co2") ?? EMISSION_DEFINITIONS[5];
    const reading = liveEmission ? emissionReading(liveEmission) : null;
    const co2G = reading ? finiteNumber(reading[co2.field]) : null;
    const co2Kg = reading ? finiteNumber(reading[co2.hourlyField]) : null;
    const waiting = !liveEmission && connectionStatus !== "disconnected";

    return (
        <section className="card" aria-label={t("live.emis.title")} aria-busy={waiting}>
            <div className="card-head">
                <div className="card-head-main">
                    <span className="card-title">{t("live.emis.title")}</span>
                    <span className="card-meta">{t("live.emis.meta")}</span>
                </div>
            </div>
            <div className="card-body">
                {!liveEmission && !waiting ? (
                    <div className="inline-empty" role="status">
                        <strong>{t("live.emis.emptyTitle")}</strong>
                        <span>{t("live.emis.emptyMeta")}</span>
                    </div>
                ) : !liveEmission || !reading ? (
                    <div aria-hidden="true">
                        <div className="poll-headline">
                            <div className="ph-left">
                                <div className="ph-label"><span className="dot" style={{ background: "var(--c-co2)" }} />{co2.label}</div>
                                <div className="ph-value"><Skeleton height={26} width={92} /></div>
                            </div>
                            <div className="ph-right"><Skeleton height={16} width={64} /></div>
                        </div>
                        <div className="mt-3 grid gap-1.75">
                            {EMISSION_DEFINITIONS.map(({ key }) => (
                                <div key={key} className="flex items-center justify-between gap-3">
                                    <Skeleton height={10} width="32%" />
                                    <Skeleton height={10} width="18%" />
                                    <Skeleton height={10} width="18%" />
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="poll-headline">
                            <div className="ph-left">
                                <div className="ph-label">
                                    <span className="dot" style={{ background: "var(--c-co2)" }} aria-hidden="true" />
                                    {co2.label}
                                </div>
                                <div className="ph-value">
                                    <span className="num">{co2G == null ? EMPTY_VALUE : formatG(co2G, lang)}</span>
                                    <small>{t("unit.gmin")}</small>
                                </div>
                            </div>
                            <div className="ph-right">
                                <div className="ph-kg">
                                    <span className="num">{co2Kg == null ? EMPTY_VALUE : formatKg(co2Kg, lang)}</span>
                                    <small>{t("unit.kgH")}</small>
                                </div>
                            </div>
                        </div>
                        <table className="poll-table">
                            <caption>{t("live.emis.caption")}</caption>
                            <thead>
                                <tr>
                                    <th scope="col">{t("table.pollutant")}</th>
                                    <th scope="col">{t("unit.gmin")}</th>
                                    <th scope="col">{t("unit.kgH")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {EMISSION_DEFINITIONS.map(({ key, label, field, hourlyField }) => (
                                    <tr key={key}>
                                        <td>
                                            <span className="p-dot" style={{ "--pc": `var(--c-${key})` } as CSSProperties} aria-hidden="true" />
                                            {label}
                                        </td>
                                        <td className="num">{formatG(finiteNumber(reading[field]) ?? undefined, lang)}</td>
                                        <td className="num">{formatKg(finiteNumber(reading[hourlyField]) ?? undefined, lang)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </>
                )}
            </div>
        </section>
    );
}
