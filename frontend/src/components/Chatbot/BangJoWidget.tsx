"use client";

import { useCallback, useState } from "react";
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
  const [minimized, setMinimized] = useState(false);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      onOpenChange(next);
      if (!next) {
        setMinimized(false);
      }
    },
    [onOpenChange],
  );

  const handleMinimize = useCallback(() => {
    setMinimized((value) => !value);
  }, []);

  if (!activated) {
    return null;
  }

  return (
    <BangJoDrawer
      open={open}
      minimized={minimized}
      onOpenChange={handleOpenChange}
      onMinimize={handleMinimize}
    />
  );
}
