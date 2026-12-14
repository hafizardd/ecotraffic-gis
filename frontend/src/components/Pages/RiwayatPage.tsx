"use client";
import HistoryTable from "../Analytics/HistoryTable";
import { useLanguage } from "@/context/LanguageContext";

export default function RiwayatPage() {
    const { t } = useLanguage();
    return (
        <div className="analytics-scroll">
            <div className="page-intro">
                <div className="title-block">
                    <span className="eyebrow">{t("view.riwayat.eyebrow")}</span>
                    <h1>{t("view.riwayat.title")}</h1>
                    <p className="page-meta">{t("history.meta")}</p>
                </div>
            </div>
            <HistoryTable />
        </div>
    );
}
