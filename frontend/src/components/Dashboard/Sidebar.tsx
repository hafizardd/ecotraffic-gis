"use client";

import NavList from "./NavList";
import type { ActiveView } from "./navigation";

// Never moves or resizes: the content panel slides over it, so the labels are
// wiped away instead of being squeezed.
export default function Sidebar({
  open,
  activeView,
  onViewChange,
}: {
  open: boolean;
  activeView: ActiveView;
  onViewChange: (view: ActiveView) => void;
}) {
  return (
    <aside
      id="sidebar"
      inert={!open}
      className="absolute inset-y-0 left-0 hidden w-60 bg-surface lg:block"
    >
      <NavList activeView={activeView} onViewChange={onViewChange} />
    </aside>
  );
}
