"use client";

import NavList from "./NavList";

// Desktop flex rail that collapses to a 48px icon rail aligned under the
// header toggle cell and expands to 240px aligned with the brand cell border.
export default function Sidebar({ open }: { open: boolean }) {
  return (
    <aside
      id="sidebar"
      data-open={open}
      className="hidden shrink-0 border-r bg-surface lg:block lg:w-12 lg:transition-width lg:duration-200 lg:ease-out lg:data-open:w-60"
    >
      <NavList collapsed={!open} />
    </aside>
  );
}
