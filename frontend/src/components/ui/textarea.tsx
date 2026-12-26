import * as React from "react";
import { cn } from "@/lib/utils";

function Textarea({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"textarea"> & {
  variant?: "default" | "composer";
}) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content w-full bg-transparent text-base placeholder:text-muted-foreground disabled:opacity-50",
        variant === "composer"
          ? // The composer card around it draws the border and the focus state.
            "max-h-60 min-h-6 resize-none outline-none"
          : "min-h-16 rounded-lg border border-input px-2.5 py-2 transition-colors disabled:bg-input/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
