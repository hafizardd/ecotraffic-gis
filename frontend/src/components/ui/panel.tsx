import type * as React from "react";
import { cn } from "@/lib/utils";

const PANEL_DIVIDERS = {
  none: "",
  "4xl": "@4xl:border-r",
  "6xl": "@6xl:border-r",
} as const;

// A cell of the ruled page grid: sections share hairlines instead of floating
// as separate cards.
function Panel({
  title,
  description,
  aside,
  divider = "none",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title: string;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  divider?: keyof typeof PANEL_DIVIDERS;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col gap-5 border-b p-4 md:p-6",
        PANEL_DIVIDERS[divider],
        className,
      )}
      {...props}
    >
      <header>
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="min-w-0 text-base">{title}</h2>
          {aside ? (
            <div className="shrink-0 text-right text-caption text-muted-foreground tabular-nums">
              {aside}
            </div>
          ) : null}
        </div>
        {description ? (
          <p className="text-caption text-muted-foreground">{description}</p>
        ) : null}
      </header>
      {children}
    </section>
  );
}

export { Panel };
