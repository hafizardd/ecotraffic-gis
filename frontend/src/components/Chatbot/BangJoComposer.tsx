"use client";

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

// Matches the backend guardrail (MAX_QUERY_CHARS).
export const MAX_QUESTION_CHARS = 500;

export interface BangJoComposerHandle { focus: () => void }

const BangJoComposer = forwardRef<BangJoComposerHandle, { disabled: boolean; onSend: (text: string) => void }>(
    function BangJoComposer({ disabled, onSend }, ref) {
        const { t } = useLanguage();
        const [value, setValue] = useState("");
        const inputRef = useRef<HTMLTextAreaElement>(null);
        const canSend = !disabled && value.trim().length > 0 && value.length <= MAX_QUESTION_CHARS;
        const remaining = MAX_QUESTION_CHARS - value.length;

        useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

        // Grow with the text up to the CSS max-height, then scroll.
        useLayoutEffect(() => {
            const node = inputRef.current;
            if (!node) return;
            node.style.height = "auto";
            node.style.height = `${node.scrollHeight}px`;
        }, [value]);

        const submit = () => {
            if (!canSend) return;
            onSend(value.trim());
            setValue("");
        };

        return (
            <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); submit(); }}>
                <div className="composer-row">
                    <textarea
                        ref={inputRef}
                        className="composer-input"
                        rows={1}
                        value={value}
                        maxLength={MAX_QUESTION_CHARS}
                        onChange={(event) => setValue(event.target.value)}
                        placeholder={t("chat.placeholder")}
                        aria-label={t("chat.inputAria")}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                submit();
                            }
                        }}
                    />
                    <button type="submit" className="composer-send" disabled={!canSend} aria-label={t("chat.send")}>
                        <Send aria-hidden="true" />
                    </button>
                </div>
                <div className="chat-note">
                    <span>{t("chat.note")}</span>
                    {remaining <= 100 && <span className="chat-count" data-low={remaining <= 20 || undefined}>{remaining}</span>}
                </div>
            </form>
        );
    },
);

export default BangJoComposer;
