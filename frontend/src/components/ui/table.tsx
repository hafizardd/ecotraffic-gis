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
  scrollable = true,
  separate = false,
  ...props
}: React.ComponentProps<"table"> & {
  bordered?: boolean;
  scrollable?: boolean;
  separate?: boolean;
}) {
  return (
    <div
      data-slot="table-container"
      className={cn(
        "relative w-full",
        scrollable ? "overflow-x-auto" : "overflow-x-clip",
      )}
    >
      <table
        data-slot="table"
        className={cn(
          "w-full caption-bottom text-sm",
          bordered && "border-b *:[tr]:last:border-b",
          separate && "border-separate border-spacing-0",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({
  className,
  sticky = false,
  ...props
}: React.ComponentProps<"thead"> & { sticky?: boolean }) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        sticky && "sticky top-0 z-1 bg-background",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({
  className,
  numeric = false,
  interactive = false,
  ...props
}: React.ComponentProps<"tbody"> & {
  numeric?: boolean;
  interactive?: boolean;
}) {
  return (
    <tbody
      data-slot="table-body"
      className={cn(
        "[&_tr:last-child]:border-0",
        numeric && "tabular-nums",
        interactive && "transition-colors hover:bg-surface",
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

const CELL_RULE = {
  none: "",
  bottom: "border-b",
  left: "border-l",
  "bottom-left": "border-b border-l",
} as const;

type CellRule = keyof typeof CELL_RULE;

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
  rule = "none",
  ...props
}: React.ComponentProps<"th"> & {
  padding?: CellPadding;
  rule?: "none" | "strong";
}) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 text-left align-middle text-caption font-normal whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        rule === "strong" && "border-b border-border-strong",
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
  rule = "none",
  ...props
}: React.ComponentProps<"td"> & {
  padding?: CellPadding;
  emphasis?: boolean;
  leadMedium?: boolean;
  rule?: CellRule;
}) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-14 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        CELL_PADDING[padding],
        CELL_RULE[rule],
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
