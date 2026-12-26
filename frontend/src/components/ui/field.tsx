"use client";

import type * as React from "react";
import * as FieldPrimitive from "@ui-sdk/react/field";
import { cn } from "@/lib/utils";

function Field({
  className,
  ...props
}: React.ComponentProps<typeof FieldPrimitive.Field>) {
  return (
    <FieldPrimitive.Field
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      {...props}
    />
  );
}

function FieldLabel({
  className,
  ...props
}: React.ComponentProps<typeof FieldPrimitive.FieldLabel>) {
  return (
    <FieldPrimitive.FieldLabel
      className={cn("text-caption text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Field, FieldLabel };
