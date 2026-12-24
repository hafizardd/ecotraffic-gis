"use client";

import NavList from "./NavList";

// Never moves or resizes: the content panel slides over it, so the labels are
// wiped away rather than being squeezed.
export default function Sidebar({ open }: { open: boolean }) {
  return (
    <aside
      id="sidebar"
      inert={!open}
      className="absolute inset-y-0 left-0 hidden w-60 bg-surface lg:block"
    >
      <NavList />
    </aside>
  );
}
