import { toWibParts } from "@/utils/wib";

// One look for every chart: hairline grid, muted ticks, and a bordered tooltip.
// Marks never animate: people are reading them.
export const CHART_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 12,
} as const;
export const CHART_GRID = {
  stroke: "var(--border)",
  vertical: false,
} as const;
export const CHART_AXIS_LINE = { stroke: "var(--border-strong)" } as const;
// Redrawing hundreds of marks on every frame of a panel slide drops frames, so
// charts wait out the 200ms slide and redraw once.
export const CHART_RESIZE_DEBOUNCE_MS = 260;
export const CHART_CURSOR = { stroke: "var(--border-strong)" } as const;

// Ranges longer than a week label days only, so give each day a single tick.
export function dailyTicks(
  timestamps: string[],
  from: string | null,
  to: string | null,
): string[] | undefined {
  if (!from || !to || Date.parse(to) - Date.parse(from) <= 7 * 86400000)
    return undefined;
  const days = new Map(
    timestamps.toReversed().map((value) => [toWibParts(value).date, value]),
  );
  return [...days.values()].toReversed();
}

export function ChartTooltip({
  label,
  rows,
}: {
  label: string;
  rows: { name: string; value: string; color?: string }[];
}) {
  return (
    <div className="flex min-w-36 flex-col gap-1 rounded-xl border bg-popover px-3 py-2 text-caption text-popover-foreground shadow-md">
      <span className="text-muted-foreground">{label}</span>
      {rows.map((row) => (
        <span key={row.name} className="flex items-center gap-2">
          <Swatch color={row.color} />
          <span className="flex-1">{row.name}</span>
          <span className="font-medium tabular-nums">{row.value}</span>
        </span>
      ))}
    </div>
  );
}

export function Swatch({ color }: { color?: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0"
      style={{ background: color }}
    />
  );
}

const PENDING_BARS = [38, 62, 46, 78, 54, 88, 42, 70, 58, 66, 50, 74];

export function ChartPending({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="flex h-full items-end gap-2 border-b border-border-strong"
    >
      {PENDING_BARS.map((height, index) => (
        <span
          key={index}
          className="flex-1 animate-pulse rounded-t-sm bg-muted"
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  );
}
