"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export default function BangJoComposer({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => void }) {
    const { t } = useLanguage();
    const [value, setValue] = useState("");
    const canSend = !disabled && value.trim().length > 0;

    const submit = () => {
        if (!canSend) return;
        onSend(value.trim());
        setValue("");
    };

    return (
        <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); submit(); }}>
            <div className="composer-row">
                <textarea
                    className="composer-input"
                    rows={1}
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    placeholder={t("chat.placeholder")}
                    aria-label={t("chat.inputAria")}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            submit();
                        }
                    }}
                />
                <button type="submit" className="composer-send" disabled={!canSend} aria-label={t("chat.send")}>
                    <Send aria-hidden="true" />
                </button>
            </div>
            <div className="chat-note">{t("chat.note")}</div>
        </form>
    );
}
