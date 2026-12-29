"use client";

import type * as React from "react";
import * as SegmentedControlPrimitive from "@ui-sdk/react/segmented-control";
import { cn } from "@/lib/utils";

function SegmentedControl<T extends string = string>({
  className,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof SegmentedControlPrimitive.SegmentedControl<T>>,
  "children"
> & { children?: React.ReactNode }) {
  return (
    <SegmentedControlPrimitive.SegmentedControl
      className={cn(
        "relative isolate inline-flex h-10 items-stretch pointer-coarse:h-11 rounded-md border border-border-strong p-0.5",
        className,
      )}
      {...props}
    >
      <SegmentedControlPrimitive.SegmentedControlIndicator className="absolute top-(--segmented-control-indicator-top) left-(--segmented-control-indicator-left) -z-10 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) rounded-sm bg-secondary" />
      {children}
    </SegmentedControlPrimitive.SegmentedControl>
  );
}

function SegmentedControlItem({
  className,
  ...props
}: React.ComponentProps<
  typeof SegmentedControlPrimitive.SegmentedControlItem
>) {
  return (
    <SegmentedControlPrimitive.SegmentedControlItem
      className={cn(
        "relative inline-flex items-center justify-center rounded-sm px-3 @max-md:px-2 font-heading text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 select-none hover:text-foreground active:bg-pressed active:duration-0 data-checked:text-foreground pointer-coarse:min-w-11 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-0.75 pointer-coarse:after:content-['']",
        className,
      )}
      {...props}
    />
  );
}

export { SegmentedControl, SegmentedControlItem };
