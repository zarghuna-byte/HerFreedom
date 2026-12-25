import type { ReactNode } from "react";

export type LegendItem = {
  /** What is on the map, for example `<FacilitySign type="police" />`. Decoration, because the label says it. */
  sign: ReactNode;
  label: string;
};

/** Says in words what each sign on a map means. */
export function Legend({ title = "Signs on the map", items }: { title?: string; items: LegendItem[] }) {
  return (
    <div className="text-sm">
      <p className="font-semibold">{title}</p>
      <ul aria-label={title} className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {items.map(({ sign, label }) => (
          <li key={label} className="flex items-center gap-2">
            {sign}
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
