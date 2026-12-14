import type { CSSProperties } from "react";

export interface SeriesToggleItem {
    key: string;
    label: string;
    color: string;
}

export default function SeriesToggles({
    items,
    active,
    onToggle,
    label,
}: {
    items: SeriesToggleItem[];
    active: ReadonlySet<string>;
    onToggle: (key: string) => void;
    label: string;
    compact?: boolean;
}) {
    return (
        <div className="poll-legend" role="group" aria-label={label}>
            {items.map((item) => (
                <button
                    key={item.key}
                    type="button"
                    className="series-chip"
                    aria-pressed={active.has(item.key)}
                    style={{ "--pc": item.color } as CSSProperties}
                    onClick={() => onToggle(item.key)}
                >
                    <i aria-hidden="true" />
                    {item.label}
                </button>
            ))}
        </div>
    );
}
