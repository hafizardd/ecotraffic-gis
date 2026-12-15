import { Bot } from "lucide-react";

// Robot avatar for the Bang Jo assistant in chat messages and launchers.
export default function BangJoAvatar({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
    return (
        <span className={`bot-avatar bot-avatar--${size}`} aria-hidden="true">
            <Bot strokeWidth={1.9} />
        </span>
    );
}
