/** The traffic light: cycling while Bang Jo thinks, then green or red. */
export default function BangJoLamps({
  state,
}: {
  state: "cycle" | "green" | "red";
}) {
  const cycle = state === "cycle";
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 gap-1 rounded-sm bg-black p-1.5 dark:bg-secondary"
    >
      <span
        data-off={state === "green"}
        className={`size-2 bg-lamp-red data-[off=true]:opacity-20 ${cycle ? "lamp-cycle" : ""}`}
      />
      <span
        data-off={!cycle}
        className={`size-2 bg-lamp-amber data-[off=true]:opacity-20 ${cycle ? "lamp-cycle lamp-delay-1" : ""}`}
      />
      <span
        data-off={state === "red"}
        className={`size-2 bg-lamp-green data-[off=true]:opacity-20 ${cycle ? "lamp-cycle lamp-delay-2" : ""}`}
      />
    </span>
  );
}
