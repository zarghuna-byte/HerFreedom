import { Bar, BarChart, CartesianGrid, LabelList, Tooltip, usePlotArea, XAxis, YAxis } from "recharts";

import type { Column } from "./ColumnChart";

type DrawingProps = { items: Column[]; format: (value: number) => string };

const TEXT = { fill: "var(--color-plum)", fontSize: "0.75rem" };
/** About how wide one character of that text is, for each pixel of the size of normal text. */
const CHARACTER = 0.75 * 0.6;

/** The only file that loads Recharts. Use `ColumnChart`. */
export default function ColumnDrawing({ items, format }: DrawingProps) {
  const shortNames = new Map(items.map(({ label, short }) => [label, short]));
  return (
    <BarChart
      data={items}
      responsive
      style={{ width: "100%", height: "100%" }}
      margin={{ top: 1.5 * textSize(), right: 0, bottom: 0, left: 0 }}
      barCategoryGap="15%"
      accessibilityLayer={false} // no stop of the Tab key: the table has the values
    >
      <CartesianGrid vertical={false} stroke="var(--color-blush)" />
      <XAxis
        dataKey="label"
        tickFormatter={(label: string) => shortNames.get(label) ?? label}
        interval="equidistantPreserveStart"
        tick={TEXT}
        tickLine={false}
        axisLine={{ stroke: "var(--color-rose)" }}
      />
      <YAxis
        domain={[0, "auto"]}
        width="auto"
        tickFormatter={format}
        tick={TEXT}
        tickLine={false}
        axisLine={false}
      />
      <Tooltip
        isAnimationActive={false}
        cursor={{ fill: "var(--color-blush)", opacity: 0.6 }}
        content={({ active, payload }) => {
          const column = payload?.[0]?.payload as Column | undefined;
          return (
            active &&
            column && (
              <div className="rounded-control bg-plum px-3 py-2 text-sm text-white shadow-raised">
                <strong>{format(column.value)}</strong> {column.label}
              </div>
            )
          );
        }}
      />
      <Bar dataKey="value" fill="var(--color-berry)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
        <LabelList dataKey="value" content={<ValueOnColumn items={items} format={format} />} />
      </Bar>
    </BarChart>
  );
}

/** On every column when there are few and the texts fit. If not, on the highest one. */
function ValueOnColumn({ items, format, ...place }: DrawingProps & Partial<Record<"x" | "y" | "width" | "index", number>>) {
  const plot = usePlotArea();
  if (!plot) return null;
  const { x = 0, y = 0, width = 0, index = 0 } = place; // Recharts adds these
  const values = items.map((item) => item.value);
  const widest = Math.max(...values.map((value) => format(value).length)) * CHARACTER * textSize();
  const allFit = items.length <= 6 && widest <= plot.width / items.length;
  if (!allFit && index !== values.indexOf(Math.max(...values))) return null;
  const middle = Math.min(Math.max(x + width / 2, plot.x + widest / 2), plot.x + plot.width - widest / 2);
  return (
    <text data-column-value x={middle} y={y - 6} textAnchor="middle" style={TEXT} className="font-semibold">
      {format(items[index]!.value)}
    </text>
  );
}

/** In pixels. The user can make it larger, and the space for text has to follow. jsdom does not know it. */
const textSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
