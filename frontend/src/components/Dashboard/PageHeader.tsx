import type { ReactNode } from "react";

// The stepped squares are the reference system's signature. They stay in the
// header band, away from data, and hide where the title needs the room.
const BLOCKS = [
  { id: "b1", tone: "bg-surface" },
  { id: "b2", tone: "bg-secondary" },
  { id: "b3", tone: "bg-surface" },
  { id: "b4", tone: "bg-[#ffaf01]" },
  { id: "b5", tone: "bg-secondary" },
  { id: "b6", tone: "bg-surface" },
  { id: "b7", tone: "bg-brand" },
  { id: "b8", tone: "bg-[#ff8204]" },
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
          {BLOCKS.map(({ id, tone }) => (
            <span key={id} className={`w-11.5 ${tone}`} />
          ))}
        </div>
      </div>
      {children ? (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 md:px-6">
          {children}
        </div>
      ) : null}
    </>
  );
}
