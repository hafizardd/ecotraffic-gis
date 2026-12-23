"use client";

import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/LanguageContext";
import { questionTexts } from "@/utils/bangjoSuggestedQuestions";

export default function BangJoQuestions({
  label,
  questionKeys,
  onSelect,
  disabled = false,
}: {
  label: string;
  questionKeys: readonly string[];
  onSelect: (text: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-wrap content-start gap-2"
    >
      {questionTexts(questionKeys, t).map((question) => (
        <Button
          key={question}
          variant="outline"
          disabled={disabled}
          className="h-auto max-w-full py-2 text-left font-sans text-caption font-normal tracking-normal whitespace-normal"
          onClick={() => onSelect(question)}
        >
          {question}
        </Button>
      ))}
    </div>
  );
}
