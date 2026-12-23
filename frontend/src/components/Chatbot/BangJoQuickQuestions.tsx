"use client";

import { useLanguage } from "@/context/LanguageContext";
import {
  QUICK_QUESTION_KEYS,
  questionTexts,
} from "@/utils/bangjoSuggestedQuestions";

export default function BangJoQuickQuestions({
  onSelect,
  disabled = false,
}: {
  onSelect: (text: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const questions = questionTexts(QUICK_QUESTION_KEYS, t);
  return (
    <div className="chat-quick">
      <div className="eyebrow">{t("chat.quick")}</div>
      <div className="quick-chips">
        {questions.map((question) => (
          <button
            key={question}
            type="button"
            className="quick-chip"
            disabled={disabled}
            onClick={() => onSelect(question)}
          >
            {question}
          </button>
        ))}
      </div>
    </div>
  );
}
