"use client";

import { MapPin, Menu, Moon, Sun } from "lucide-react";
import { useEmissionsContext } from "@/context/EmissionsContext";
import { useLanguage } from "@/context/LanguageContext";
import { useTheme } from "@/context/ThemeContext";
import { formatTimeWib } from "@/i18n/format";
import { requestBangJoOpen } from "@/utils/selectionStore";
import BangJoAvatar from "@/components/Chatbot/BangJoAvatar";

export default function TopHeader({ onMenuClick, menuOpen, section, title }: { onMenuClick: () => void; menuOpen: boolean; section: string; title: string }) {
    const { connectionStatus, lastMessageAt } = useEmissionsContext();
    const { t, lang, setLang } = useLanguage();
    const { theme, setTheme } = useTheme();

    const status = connectionStatus === "connected"
        ? { tone: "live", key: "status.live" }
        : connectionStatus === "connecting"
            ? { tone: "connecting", key: "status.connecting" }
            : { tone: "offline", key: "status.offline" };
    const updatedAt = lastMessageAt ? formatTimeWib(lastMessageAt, lang) : null;
    const updatedLabel = updatedAt ? t("status.lastFrame", { t: updatedAt }) : t("status.waiting");

    return (
        <header className="app-header">
            <button
                id="mobile-menu-trigger"
                type="button"
                className="menu-btn"
                onClick={onMenuClick}
                aria-label={t("nav.open")}
                aria-controls="primary-navigation"
                aria-expanded={menuOpen}
            >
                <Menu className="icon" strokeWidth={1.8} aria-hidden="true" />
            </button>
            <div className="view-head">
                <span className="eyebrow">{section}</span>
                <strong>{title}</strong>
            </div>
            <div className="camera-ident">
                <span className="pin" aria-hidden="true"><MapPin /></span>
                <div className="camera-id-copy">
                    <div className="camera-id-top">
                        <strong>{t("camera.name")}</strong>
                    </div>
                    <div className="camera-id-sub">
                        <span className="status-badge" data-status={status.tone} role="status" aria-live="polite">
                            <span className="dot" aria-hidden="true" />
                            <b>{t(status.key)}</b>
                        </span>
                        <span className="sep" aria-hidden="true">·</span>
                        <span>{updatedLabel}</span>
                    </div>
                </div>
            </div>
            <div className="header-actions">
                <span className="header-sep" aria-hidden="true" />
                <div className="toggle-group" role="group" aria-label={t("theme.group")}>
                    <button
                        type="button"
                        className="tgl"
                        aria-pressed={theme === "light"}
                        aria-label={t("theme.light")}
                        title={t("theme.light")}
                        onClick={() => setTheme("light")}
                    >
                        <Sun aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="tgl"
                        aria-pressed={theme === "dark"}
                        aria-label={t("theme.dark")}
                        title={t("theme.dark")}
                        onClick={() => setTheme("dark")}
                    >
                        <Moon aria-hidden="true" />
                    </button>
                </div>
                <div className="toggle-group" role="group" aria-label={t("lang.group")}>
                    <button
                        type="button"
                        className="tgl"
                        aria-pressed={lang === "id"}
                        aria-label={t("lang.id")}
                        onClick={() => setLang("id")}
                    >
                        ID
                    </button>
                    <button
                        type="button"
                        className="tgl"
                        aria-pressed={lang === "en"}
                        aria-label={t("lang.en")}
                        onClick={() => setLang("en")}
                    >
                        EN
                    </button>
                </div>
                <span className="header-sep" aria-hidden="true" />
                <button
                    type="button"
                    className="chat-open-btn"
                    aria-label={t("bangjo.open")}
                    aria-haspopup="dialog"
                    onClick={() => requestBangJoOpen()}
                >
                    <BangJoAvatar size="sm" />
                    <span className="chat-btn-label">{t("bangjo.open")}</span>
                </button>
            </div>
        </header>
    );
}
