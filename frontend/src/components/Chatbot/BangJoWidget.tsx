"use client";

import { useCallback, useEffect, useState } from "react";
import useBangJoChat from "@/hooks/useBangJoChat";
import BangJoPanel from "./BangJoPanel";
import { subscribeBangJoOpen, subscribeBangJoQuestion } from "@/utils/selectionStore";

export default function BangJoWidget() {
    const [open, setOpen] = useState(false);
    const [minimized, setMinimized] = useState(false);
    const { messages, isTyping, sendMessage, clearChat } = useBangJoChat();

    useEffect(
        () => subscribeBangJoOpen(() => {
            setOpen(true);
            setMinimized(false);
        }),
        [],
    );

    useEffect(
        () => subscribeBangJoQuestion((question) => {
            setOpen(true);
            setMinimized(false);
            sendMessage(question);
        }),
        [sendMessage],
    );

    const closePanel = useCallback(() => {
        setOpen(false);
        setMinimized(false);
        window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".chat-open-btn")?.focus());
    }, []);
    const toggleMinimize = useCallback(() => setMinimized((value) => !value), []);

    return (
        <BangJoPanel
            open={open}
            messages={messages}
            isTyping={isTyping}
            minimized={minimized}
            onSend={sendMessage}
            onClear={clearChat}
            onMinimize={toggleMinimize}
            onClose={closePanel}
        />
    );
}
