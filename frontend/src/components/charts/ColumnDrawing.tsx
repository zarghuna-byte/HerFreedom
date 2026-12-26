import { useId } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Tooltip, usePlotArea, XAxis, YAxis } from "recharts";

import type { Column } from "./ColumnChart";

export type DrawingProps = {
  items: Column[];
  format: (value: number) => string;
  /** The word for a column without a value. */
  noValue: string;
};

const TEXT = { fill: "var(--color-plum)", fontSize: "0.75rem" };
/** About how wide one character of that text is, for each pixel of the size of normal text. */
const CHARACTER = 0.75 * 0.6;

/** The only file that loads Recharts. Use `ColumnChart`. */
export default function ColumnDrawing({ items, format, noValue }: DrawingProps) {
  const shortNames = new Map(items.map(({ label, short }) => [label, short]));
  const values = items.flatMap(({ value }) => value ?? []);
  // Half a report does not exist, so an axis for counts has whole numbers only. A share can have decimals.
  const areCounts = values.every(Number.isInteger);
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
        // Both follow the size of the text, or the first name touches the 0 of the other axis when the text is large.
        tickSize={0}
        tickMargin={0.5 * textSize()}
        height={1.875 * textSize()}
        axisLine={{ stroke: "var(--color-rose)" }}
      />
      <YAxis
        domain={[0, "auto"]}
        allowDecimals={!areCounts}
        tickCount={areCounts ? Math.min(5, Math.max(1, ...values) + 1) : 5} // 2 reports: up to 2 and not up to 4
        width="auto"
        tickFormatter={format}
        tick={TEXT}
        tickLine={false}
        axisLine={false}
      />
      <Tooltip
        isAnimationActive={false}
        filterNull={false}
        cursor={{ fill: "var(--color-blush)", opacity: 0.6 }}
        content={({ active, payload }) => {
          const column = payload?.[0]?.payload as Column | undefined;
          return (
            active &&
            column && (
              <div className="rounded-control bg-plum px-3 py-2 text-sm text-white shadow-raised">
                <strong>{column.value === null ? noValue : format(column.value)}</strong> {column.label}
              </div>
            )
          );
        }}
      />
      <Bar dataKey="value" fill="var(--color-berry)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
        <LabelList dataKey="value" content={<ValueOnColumn items={items} format={format} />} />
      </Bar>
      <NoValueMarks items={items} />
    </BarChart>
  );
}

type ValueOnColumnProps = Pick<DrawingProps, "items" | "format"> &
  Partial<Record<"y" | "index", number>>; // Recharts adds these

/** On every column when there are few and the texts fit. If not, on the highest one, and on each equal one with room. */
function ValueOnColumn({ items, format, y = 0, index = 0 }: ValueOnColumnProps) {
  const plot = usePlotArea();
  const value = items[index]!.value;
  if (!plot || value === null) return null;
  const values = items.flatMap((item) => item.value ?? []);
  const widest = Math.max(...values.map((value) => format(value).length)) * CHARACTER * textSize();
  const room = widest + CHARACTER * textSize(); // with a space, or three columns of 24 read as 242424
  const place = plot.width / items.length;
  const allFit = items.length <= 6 && room <= place;
  const middleOf = (i: number) =>
    Math.min(Math.max(plot.x + (i + 0.5) * place, plot.x + widest / 2), plot.x + plot.width - widest / 2);
  if (!allFit) {
    const highest = Math.max(...values);
    let last = -Infinity;
    const hasRoom = items.map((item, i) => {
      if (item.value !== highest || middleOf(i) - last < room) return false;
      last = middleOf(i);
      return true;
    });
    if (!hasRoom[index]) return null;
  }
  return (
    <text data-column-value x={middleOf(index)} y={y - 6} textAnchor="middle" style={TEXT} className="font-semibold">
      {format(value)}
    </text>
  );
}

/** Lines over the whole height, in the place of a column. Anything lower would look like a value. */
function NoValueMarks({ items }: Pick<DrawingProps, "items">) {
  const plot = usePlotArea();
  const lines = useId();
  if (!plot) return null;
  const width = plot.width / items.length;
  return (
    <>
      <pattern id={lines} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="1" x2="1" y2="6" stroke="var(--color-berry)" strokeWidth="1" />
      </pattern>
      {items.map(
        ({ label, value }, i) =>
          value === null && (
            <rect
              key={label}
              data-no-value
              x={plot.x + i * width}
              y={plot.y}
              width={width}
              height={plot.height}
              fill={`url(#${lines})`}
            />
          ),
      )}
    </>
  );
}

/** In pixels. The user can make it larger, and the space for text has to follow. jsdom does not know it. */
const textSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
