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
      variant="outline"
      spacing={1}
      value={active}
      onValueChange={(next) =>
        onChange(
          items.map((item) => item.key).filter((key) => next.includes(key)),
        )
      }
      aria-label={label}
      className="w-auto flex-wrap"
    >
      {items.map((item) => (
        <ToggleGroupItem
          key={item.key}
          value={item.key}
          className="gap-2 text-caption not-aria-pressed:text-muted-foreground not-aria-pressed:[&>span]:opacity-30"
        >
          <Swatch color={item.color} />
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
