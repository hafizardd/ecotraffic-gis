"use client";

import dynamic from "next/dynamic";

const BangJoDrawer = dynamic(() => import("./BangJoDrawer"), { ssr: false });

export default function BangJoWidget({
  activated,
  open,
  onOpenChange,
}: {
  activated: boolean;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  if (!activated) {
    return null;
  }

  return <BangJoDrawer open={open} onOpenChange={onOpenChange} />;
}
