import * as React from "react";
import { cn } from "@/lib/utils";

function Marker({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="marker"
      className={cn(
        "flex min-h-4 w-full items-center gap-2 text-left font-serif text-base text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function MarkerContent({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="marker-content"
      className={cn("min-w-0 wrap-break-word", className)}
      {...props}
    />
  );
}

export { Marker, MarkerContent };
