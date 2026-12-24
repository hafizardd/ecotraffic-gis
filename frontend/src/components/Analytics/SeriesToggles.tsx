import { Swatch } from "@/components/charts/theme";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

// Doubles as the chart's legend: the swatch names a line and the toggle hides it.
export default function SeriesToggles<T extends string>({
  items,
  active,
  onChange,
  label,
}: {
  items: { key: T; label: string; color: string }[];
  active: T[];
  onChange: (keys: T[]) => void;
  label: string;
}) {
  return (
    <ToggleGroup
      multiple
      variant="series"
      spacing={1}
      value={active}
      onValueChange={(next) => {
        const nextSet = new Set(next);
        onChange(
          items.map((item) => item.key).filter((key) => nextSet.has(key)),
        );
      }}
      aria-label={label}
      className="w-auto flex-wrap"
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.key} value={item.key}>
          <Swatch color={item.color} />
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
