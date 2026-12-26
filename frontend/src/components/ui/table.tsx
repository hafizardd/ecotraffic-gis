"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

const CELL_PADDING = {
  default: "px-4",
  none: "px-0",
  tight: "px-2",
  "tight-end": "px-2 last:px-0",
  "bleed-start": "px-4 md:pl-6",
  "bleed-end": "px-4 md:pr-6",
} as const;

type CellPadding = keyof typeof CELL_PADDING;

function Table({
  className,
  bordered = false,
  ...props
}: React.ComponentProps<"table"> & { bordered?: boolean }) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn(
          "w-full caption-bottom text-sm",
          bordered && "border-b *:[tr]:last:border-b",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({
  className,
  numeric = false,
  ...props
}: React.ComponentProps<"tbody"> & { numeric?: boolean }) {
  return (
    <tbody
      data-slot="table-body"
      className={cn(
        "[&_tr:last-child]:border-0",
        numeric && "tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({
  className,
  interactive = true,
  numeric = false,
  leadMedium = false,
  ...props
}: React.ComponentProps<"tr"> & {
  interactive?: boolean;
  numeric?: boolean;
  leadMedium?: boolean;
}) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors data-[state=selected]:bg-muted",
        interactive && "hover:bg-surface",
        numeric && "tabular-nums",
        leadMedium && "first:font-medium",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  padding = "default",
  ...props
}: React.ComponentProps<"th"> & { padding?: CellPadding }) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 text-left align-middle text-caption font-normal whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        CELL_PADDING[padding],
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  padding = "default",
  emphasis = false,
  leadMedium = false,
  ...props
}: React.ComponentProps<"td"> & {
  padding?: CellPadding;
  emphasis?: boolean;
  leadMedium?: boolean;
}) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-14 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        CELL_PADDING[padding],
        emphasis && "font-medium",
        leadMedium && "first-of-type:font-medium",
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
};
