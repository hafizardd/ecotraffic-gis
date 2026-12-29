"use client";

import type * as React from "react";
import * as CalendarPrimitive from "@ui-sdk/react/calendar";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

function Calendar({
  className,
  previousLabel,
  nextLabel,
  ...props
}: Omit<React.ComponentProps<typeof CalendarPrimitive.Calendar>, "children"> & {
  previousLabel: string;
  nextLabel: string;
}) {
  const step = cn(
    buttonVariants({ variant: "ghost", size: "icon-sm" }),
    "active:scale-100 active:bg-pressed active:duration-0",
  );
  return (
    <CalendarPrimitive.Calendar
      className={cn("flex flex-col gap-3", className)}
      {...props}
    >
      <div className="flex items-center justify-between">
        <CalendarPrimitive.CalendarPrevious
          aria-label={previousLabel}
          className={step}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </CalendarPrimitive.CalendarPrevious>
        <CalendarPrimitive.CalendarHeading className="font-heading text-sm font-medium" />
        <CalendarPrimitive.CalendarNext aria-label={nextLabel} className={step}>
          <ChevronRightIcon aria-hidden="true" />
        </CalendarPrimitive.CalendarNext>
      </div>
      <CalendarPrimitive.CalendarGrid className="w-full table-fixed border-collapse">
        <CalendarPrimitive.CalendarWeekdays>
          {(index) => (
            <CalendarPrimitive.CalendarWeekday
              index={index}
              className="h-8 text-xs font-normal text-muted-foreground"
            />
          )}
        </CalendarPrimitive.CalendarWeekdays>
        <CalendarPrimitive.CalendarWeeks>
          {(cell) => (
            <CalendarPrimitive.CalendarDay
              value={cell.date}
              className="h-9 p-0 text-center text-sm tabular-nums transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0 data-disabled:pointer-events-none data-disabled:opacity-40 data-outside:text-muted-foreground data-preview:bg-secondary data-range-end:rounded-r-sm data-range-end:bg-primary! data-range-end:text-primary-foreground data-range-middle:bg-secondary data-range-start:rounded-l-sm data-range-start:bg-primary! data-range-start:text-primary-foreground data-today:font-semibold data-today:underline data-today:underline-offset-4"
            />
          )}
        </CalendarPrimitive.CalendarWeeks>
      </CalendarPrimitive.CalendarGrid>
    </CalendarPrimitive.Calendar>
  );
}

export { Calendar };
