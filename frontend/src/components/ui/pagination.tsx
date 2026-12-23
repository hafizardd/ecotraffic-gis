"use client";

import type * as React from "react";
import * as PaginationPrimitive from "@ui-sdk/react/pagination";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

const STEP_CLASS = cn(
  buttonVariants({ variant: "outline", size: "icon" }),
  "size-9 pointer-coarse:size-11 data-disabled:pointer-events-none data-disabled:opacity-50",
);

function Pagination({
  className,
  ...props
}: React.ComponentProps<typeof PaginationPrimitive.Pagination>) {
  return (
    <PaginationPrimitive.Pagination
      className={cn("flex items-center gap-2", className)}
      {...props}
    />
  );
}

function PaginationPrevious({
  className,
  ...props
}: React.ComponentProps<typeof PaginationPrimitive.PaginationPrevious>) {
  return (
    <PaginationPrimitive.PaginationPrevious
      className={cn(STEP_CLASS, className)}
      {...props}
    />
  );
}

function PaginationNext({
  className,
  ...props
}: React.ComponentProps<typeof PaginationPrimitive.PaginationNext>) {
  return (
    <PaginationPrimitive.PaginationNext
      className={cn(STEP_CLASS, className)}
      {...props}
    />
  );
}

export { Pagination, PaginationNext, PaginationPrevious };
