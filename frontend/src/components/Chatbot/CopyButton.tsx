"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/LanguageContext";

export default function CopyButton({ text }: { text: string }) {
  const { t } = useLanguage();
  const [copies, setCopies] = useState(0);
  const copied = copies > 0;
  const label = t(copied ? "chat.copied" : "chat.copy");

  useEffect(() => {
    if (copies === 0) {
      return;
    }
    const timer = window.setTimeout(() => setCopies(0), 1500);
    return () => window.clearTimeout(timer);
  }, [copies]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopies((count) => count + 1);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  };

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      <span className="relative size-4" aria-hidden="true">
        <Copy
          data-copied={copied}
          className="absolute inset-0 transition duration-150 ease-out data-[copied=true]:scale-90 data-[copied=true]:opacity-0 motion-reduce:data-[copied=true]:scale-100"
        />
        <Check
          data-copied={copied}
          className="absolute inset-0 transition duration-150 ease-out data-[copied=false]:scale-90 data-[copied=false]:opacity-0 motion-reduce:data-[copied=false]:scale-100"
        />
      </span>
    </Button>
  );
}
