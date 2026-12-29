"use client";

import type * as React from "react";
import { TimeInput as TimeInputPrimitive } from "@ui-sdk/react/time-input";
import { cn } from "@/lib/utils";

function TimeInput({
  className,
  ...props
}: React.ComponentProps<typeof TimeInputPrimitive>) {
  return (
    <TimeInputPrimitive
      className={cn(
        "flex h-10 items-center rounded-md border border-input px-3 text-sm tabular-nums pointer-coarse:h-11 *:data-[slot=time-input-segment]:rounded-sm *:data-[slot=time-input-segment]:text-center *:data-[type=hour]:w-7 *:data-[type=minute]:w-7 *:data-[slot=time-input-segment]:outline-none *:data-[slot=time-input-segment]:focus:bg-primary *:data-[slot=time-input-segment]:focus:text-primary-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { TimeInput };
