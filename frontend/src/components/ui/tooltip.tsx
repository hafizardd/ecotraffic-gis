"use client";

import * as React from "react";
import {
  TooltipContent as TooltipContentPrimitive,
  Tooltip as TooltipPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
} from "@ui-sdk/react/tooltip";
import { cn } from "@/lib/utils";

function Tooltip({
  delay = 250,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive>) {
  return <TooltipPrimitive delay={delay} {...props} />;
}

const TOOLTIP_TRIGGER_CLASSES = {
  default: "",
  nav: "flex h-11 items-center gap-2.5 overflow-hidden rounded-md px-3 font-heading text-sm font-medium tracking-wide text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-pressed active:duration-0 aria-[current=page]:bg-secondary aria-[current=page]:text-foreground md:h-9 lg:px-2.5",
} as const;

function TooltipTrigger({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof TooltipTriggerPrimitive> & {
  variant?: keyof typeof TOOLTIP_TRIGGER_CLASSES;
}) {
  return (
    <TooltipTriggerPrimitive
      className={cn(TOOLTIP_TRIGGER_CLASSES[variant], className)}
      {...props}
    />
  );
}

function TooltipContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "top",
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof TooltipContentPrimitive>) {
  return (
    <TooltipContentPrimitive
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(
        "rounded-md bg-primary px-2.5 py-1 font-heading text-xs font-medium tracking-wide text-primary-foreground shadow-md select-none origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-out data-instant:transition-none data-ending-style:scale-97 data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-97 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

export { Tooltip, TooltipContent, TooltipTrigger };
