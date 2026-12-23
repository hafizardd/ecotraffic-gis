import type * as React from "react";
import { cn } from "cn";

// A cell of the ruled page grid: sections share hairlines instead of floating
// as separate cards.
function Panel({
  title,
  description,
  aside,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title: string;
  description?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col gap-5 border-b p-4 md:p-6",
        className,
      )}
      {...props}
    >
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base">{title}</h2>
          {description && (
            <p className="text-caption text-muted-foreground">{description}</p>
          )}
        </div>
        {aside && (
          <div className="shrink-0 text-right text-caption leading-6 text-muted-foreground tabular-nums">
            {aside}
          </div>
        )}
      </header>
      {children}
    </section>
  );
}

export { Panel };
