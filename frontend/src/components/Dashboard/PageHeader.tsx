import type { ReactNode } from "react";

// The stepped squares are the reference system's signature. They stay in the
// header band, away from data, and hide where the title needs the room.
const BLOCKS = [
  "bg-surface",
  "bg-secondary",
  "bg-surface",
  "bg-[#ffaf01]",
  "bg-secondary",
  "bg-surface",
  "bg-brand",
  "bg-[#ff8204]",
];

export default function PageHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex items-stretch justify-between overflow-hidden border-b">
        <h1 className="px-4 py-5 text-title md:px-6 @3xl:text-title-lg">
          {title}
        </h1>
        <div
          aria-hidden="true"
          className="hidden h-23 shrink-0 grid-cols-4 self-end @3xl:grid"
        >
          {BLOCKS.map((tone, index) => (
            <span key={index} className={`w-11.5 ${tone}`} />
          ))}
        </div>
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 md:px-6">
          {children}
        </div>
      )}
    </>
  );
}
