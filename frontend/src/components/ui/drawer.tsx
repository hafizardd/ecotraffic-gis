"use client";

import * as React from "react";
import * as DrawerPrimitive from "@ui-sdk/react/drawer";
import { cn } from "@/lib/utils";

type SwipeDirection = "up" | "down" | "left" | "right";

type DrawerContextProps = {
  hasSnapPoints: boolean;
  modal: React.ComponentProps<typeof DrawerPrimitive.Drawer>["modal"];
  showSwipeHandle: boolean;
  swipeDirection: SwipeDirection;
};

const DrawerContext = React.createContext<DrawerContextProps | null>(null);

// UI SDK names the edge a drawer comes from, not the way it swipes out.
const SIDES = {
  down: "bottom",
  up: "top",
  left: "left",
  right: "right",
} as const;

function useDrawer() {
  const context = React.useContext(DrawerContext);

  if (!context) {
    throw new Error("useDrawer must be used within a Drawer.");
  }

  return context;
}

function Drawer({
  modal = true,
  showSwipeHandle = false,
  snapPoints,
  swipeDirection = "down",
  ...props
}: Omit<React.ComponentProps<typeof DrawerPrimitive.Drawer>, "side"> & {
  showSwipeHandle?: boolean;
  swipeDirection?: SwipeDirection;
}) {
  const hasSnapPoints = snapPoints != null && snapPoints.length > 0;
  const contextValue = React.useMemo(
    () => ({ hasSnapPoints, modal, showSwipeHandle, swipeDirection }),
    [hasSnapPoints, modal, showSwipeHandle, swipeDirection],
  );

  return (
    <DrawerContext.Provider value={contextValue}>
      <DrawerPrimitive.Drawer
        modal={modal}
        snapPoints={snapPoints}
        side={SIDES[swipeDirection]}
        {...props}
      />
    </DrawerContext.Provider>
  );
}

const DRAWER_EDGE_CLASSES = {
  none: "",
  left: "border-l transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0 -outline-offset-2!",
  right:
    "border-r transition-colors duration-150 hover:bg-accent active:bg-pressed active:duration-0 -outline-offset-2!",
} as const;

function DrawerTrigger({
  className,
  edge = "none",
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerTrigger> & {
  edge?: keyof typeof DRAWER_EDGE_CLASSES;
}) {
  return (
    <DrawerPrimitive.DrawerTrigger
      className={cn(DRAWER_EDGE_CLASSES[edge], className)}
      {...props}
    />
  );
}

function DrawerClose({
  className,
  edge = "none",
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerClose> & {
  edge?: keyof typeof DRAWER_EDGE_CLASSES;
}) {
  return (
    <DrawerPrimitive.DrawerClose
      className={cn(DRAWER_EDGE_CLASSES[edge], className)}
      {...props}
    />
  );
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerBackdrop>) {
  return (
    <DrawerPrimitive.DrawerBackdrop
      className={cn("fixed inset-0 bg-black/40 select-none ", className)}
      {...props}
    />
  );
}

function DrawerSwipeHandle({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerHandle>) {
  return (
    <DrawerPrimitive.DrawerHandle
      aria-label="Resize"
      className={cn(
        "relative z-10 flex shrink-0 group-data-[swipe-axis=x]/drawer-popup:h-full group-data-[swipe-axis=x]/drawer-popup:w-3 group-data-[swipe-axis=x]/drawer-popup:items-center group-data-[swipe-axis=y]/drawer-popup:h-3 group-data-[swipe-axis=y]/drawer-popup:w-full group-data-[swipe-axis=y]/drawer-popup:justify-center group-data-[swipe-direction=down]/drawer-popup:items-end group-data-[swipe-direction=left]/drawer-popup:order-last group-data-[swipe-direction=left]/drawer-popup:justify-start group-data-[swipe-direction=right]/drawer-popup:justify-end group-data-[swipe-direction=up]/drawer-popup:order-last group-data-[swipe-direction=up]/drawer-popup:items-start after:block after:shrink-0 after:rounded-full after:bg-muted group-data-[swipe-axis=x]/drawer-popup:after:h-24 group-data-[swipe-axis=x]/drawer-popup:after:w-1 group-data-[swipe-axis=y]/drawer-popup:after:h-1 group-data-[swipe-axis=y]/drawer-popup:after:w-24 ",
        className,
      )}
      {...props}
    />
  );
}

const DRAWER_SURFACE_CLASSES = {
  popover: "bg-popover text-popover-foreground",
  background: "bg-background text-foreground shadow-md",
  surface: "bg-surface text-foreground",
} as const;

function DrawerContent({
  className,
  children,
  surface = "popover",
  square = false,
  borderless = false,
  safeArea = false,
  ...props
}: Omit<
  React.ComponentProps<typeof DrawerPrimitive.DrawerContent>,
  "children"
> & {
  children?: React.ReactNode;
  surface?: keyof typeof DRAWER_SURFACE_CLASSES;
  square?: boolean;
  /** For a drawer that covers the whole screen. */
  borderless?: boolean;
  /** Keeps content clear of a notch, for a full-height drawer on the right. */
  safeArea?: boolean;
}) {
  const { hasSnapPoints, modal, showSwipeHandle, swipeDirection } = useDrawer();
  const swipeAxis =
    swipeDirection === "down" || swipeDirection === "up" ? "y" : "x";

  return (
    <>
      {modal === true && <DrawerOverlay />}
      <DrawerPrimitive.DrawerContent
        data-swipe-axis={swipeAxis}
        data-swipe-direction={swipeDirection}
        data-snap-points={hasSnapPoints ? "" : undefined}
        className={cn(
          "group/drawer-popup flex max-h-(--drawer-content-max-height,none) min-h-0 flex-col text-sm data-nested-open:overflow-hidden data-nested-open:brightness-95 data-[swipe-axis=x]:h-full data-[swipe-axis=x]:w-3/4 data-[swipe-axis=x]:flex-row data-[swipe-axis=y]:w-full data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-6rem)] data-[swipe-direction=down]:rounded-t-xl data-[swipe-direction=down]:border-t data-[swipe-direction=left]:rounded-r-xl data-[swipe-direction=left]:border-r data-[swipe-direction=right]:rounded-l-xl data-[swipe-direction=right]:border-l data-[swipe-direction=up]:rounded-b-xl data-[swipe-direction=up]:border-b data-[swipe-axis=x]:sm:max-w-sm",
          DRAWER_SURFACE_CLASSES[surface],
          square && "rounded-none!",
          borderless && "border-0! pl-safe",
          safeArea && "pt-safe pr-safe",
          className,
        )}
        {...props}
      >
        {showSwipeHandle ? <DrawerSwipeHandle /> : null}
        <div
          data-slot="drawer-content"
          className="flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] transition-opacity duration-300 ease-[cubic-bezier(0.45,1.005,0,1.005)] select-text group-data-dragging/drawer-popup:select-none group-data-nested-open/drawer-popup:opacity-0"
        >
          {children}
        </div>
      </DrawerPrimitive.DrawerContent>
    </>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex shrink-0 flex-col gap-0.5 p-4 pb-0 group-data-[swipe-axis=y]/drawer-popup:text-center md:gap-0.5 md:text-left",
        className,
      )}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex shrink-0 flex-col gap-2 p-4 pt-0", className)}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  inset = "none",
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerTitle> & {
  inset?: "none" | "bar" | "nav";
}) {
  return (
    <DrawerPrimitive.DrawerTitle
      className={cn(
        "font-heading text-base font-medium text-foreground",
        inset === "bar" && "px-4",
        inset === "nav" && "pl-5",
        className,
      )}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.DrawerDescription>) {
  return (
    <DrawerPrimitive.DrawerDescription
      className={cn("text-sm text-balance text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerOverlay,
  DrawerSwipeHandle,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
