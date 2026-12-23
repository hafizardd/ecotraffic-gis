"use client";

import type * as React from "react";
import * as NumberInputPrimitive from "@ui-sdk/react/number-input";
import { cn } from "cn";
import { MinusIcon, PlusIcon } from "lucide-react";

function NumberInput({
  className,
  ...props
}: React.ComponentProps<typeof NumberInputPrimitive.NumberInput>) {
  return (
    <NumberInputPrimitive.NumberInput
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    />
  );
}

function NumberInputControl({
  className,
  ...props
}: React.ComponentProps<typeof NumberInputPrimitive.NumberInputControl>) {
  return (
    <NumberInputPrimitive.NumberInputControl
      className={cn(
        "h-9 w-16 pointer-coarse:h-11 rounded-md border border-input bg-transparent text-center text-sm text-foreground tabular-nums disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function NumberInputStepper({
  decrementLabel,
  incrementLabel,
  ...props
}: React.ComponentProps<typeof NumberInputPrimitive.NumberInputControl> & {
  decrementLabel: string;
  incrementLabel: string;
}) {
  const step =
    "grid w-10 place-items-center text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-4";
  return (
    <NumberInputPrimitive.NumberInputGroup className="flex h-10 items-stretch overflow-hidden rounded-md border border-input">
      <NumberInputPrimitive.NumberInputDecrement
        aria-label={decrementLabel}
        className={step}
      >
        <MinusIcon aria-hidden="true" />
      </NumberInputPrimitive.NumberInputDecrement>
      <NumberInputControl
        className="h-auto w-full min-w-0 flex-1 rounded-none border-y-0"
        {...props}
      />
      <NumberInputPrimitive.NumberInputIncrement
        aria-label={incrementLabel}
        className={step}
      >
        <PlusIcon aria-hidden="true" />
      </NumberInputPrimitive.NumberInputIncrement>
    </NumberInputPrimitive.NumberInputGroup>
  );
}

export { NumberInput, NumberInputControl, NumberInputStepper };
