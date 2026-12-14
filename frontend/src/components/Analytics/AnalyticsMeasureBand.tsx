import type { ReactNode } from "react";

export interface AnalyticsMeasureItem {
    label: string;
    value: ReactNode;
    tone?: "default" | "live" | "estimated" | "stale";
}

export default function AnalyticsMeasureBand({
    items,
    label,
}: {
    items: AnalyticsMeasureItem[];
    label?: string;
}) {
    return (
        <dl className="measure-band" aria-label={label}>
            {items.map((item, index) => (
                <div key={`${item.label}-${index}`} className="m-cell">
                    <dt className="m-label">{item.label}</dt>
                    <dd className="m-value">{item.value}</dd>
                </div>
            ))}
        </dl>
    );
}
