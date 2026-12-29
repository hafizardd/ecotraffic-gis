"use client";

import NavList from "./NavList";

// Stays 240px wide under the content panel, which leaves a 48px icon strip
// showing when collapsed.
export default function Sidebar({ open }: { open: boolean }) {
  return (
    <aside
      id="sidebar"
      className="absolute inset-y-0 left-0 hidden w-60 border-r border-transparent bg-surface lg:block"
    >
      <NavList collapsed={!open} />
    </aside>
  );
}
