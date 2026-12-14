"use client";

import { useLanguage } from "@/context/LanguageContext";
import { SUGGESTED_QUESTION_KEYS, questionTexts } from "@/utils/bangjoSuggestedQuestions";

export default function BangJoSuggestedQuestions({ onSelect }: { onSelect: (text: string) => void }) {
    const { t } = useLanguage();
    const questions = questionTexts(SUGGESTED_QUESTION_KEYS, t);
    return (
        <div className="suggested-block">
            <div className="eyebrow">{t("chat.suggested")}</div>
            <div className="quick-chips">
                {questions.map((question) => (
                    <button key={question} type="button" className="quick-chip" onClick={() => onSelect(question)}>
                        {question}
                    </button>
                ))}
            </div>
        </div>
    );
}
