"use client";

import dynamic from "next/dynamic";

const BangJoDrawer = dynamic(() => import("./BangJoDrawer"), { ssr: false });

export default function BangJoWidget({
  activated,
  open,
  instantOpen,
  onOpenChange,
  onInstantOpenDone,
}: {
  activated: boolean;
  open: boolean;
  instantOpen: boolean;
  onOpenChange: (next: boolean) => void;
  onInstantOpenDone: () => void;
}) {
  if (!activated) {
    return null;
  }

  return (
    <BangJoDrawer
      open={open}
      instantOpen={instantOpen}
      onOpenChange={onOpenChange}
      onInstantOpenDone={onInstantOpenDone}
    />
  );
}
