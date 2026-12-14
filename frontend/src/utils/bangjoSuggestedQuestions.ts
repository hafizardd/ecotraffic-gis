// Initial "suggested questions" for an empty Bang Jo conversation. Pure logic so
// it can be unit-tested without rendering: one meta question plus one tied to
// the current map selection (falling back to a general question when nothing is
// selected).

export type SuggestedTarget = "segment" | null;

export interface SuggestedContext {
    target: SuggestedTarget;
}

const META_QUESTION = "Apa itu EcoTraffic dan bagaimana cara membacanya?";

const SELECTION_QUESTION: Record<"segment" | "none", string> = {
    segment: "Apa prioritas intervensi untuk koridor ini?",
    none: "Koridor mana yang emisinya paling tinggi?",
};

export function suggestedQuestions({ target }: SuggestedContext): string[] {
    return [META_QUESTION, SELECTION_QUESTION[target ?? "none"]];
}
