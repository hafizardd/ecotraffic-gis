"use client";

import type * as React from "react";
import * as SegmentedControlPrimitive from "@ui-sdk/react/segmented-control";
import { cn } from "cn";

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
        "relative isolate inline-flex h-10 items-stretch rounded-md border border-border-strong p-0.5",
        className,
      )}
      {...props}
    >
      <SegmentedControlPrimitive.SegmentedControlIndicator className="absolute top-(--segmented-control-indicator-top) left-(--segmented-control-indicator-left) -z-10 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) rounded-sm bg-secondary transition-[left,width] duration-150 ease-out data-[activation-direction=none]:transition-none" />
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
        "inline-flex items-center justify-center rounded-sm px-3 font-heading text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 select-none hover:text-foreground data-checked:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { SegmentedControl, SegmentedControlItem };
