import "./ColumnChart.css";

import { Component, type ComponentType, lazy, Suspense, useRef } from "react";

import { Button } from "../common/Button";
import type { DrawingProps } from "./ColumnDrawing";
import { NOT_KNOWN, NOTHING } from "./format";

export type Column = {
  label: string;
  /** For the axis, where there is little room. */
  short: string;
  /** Null when there is no number to show. The column keeps its place and gets a mark. Never write 0 for it. */
  value: number | null;
};

type ColumnChartProps = {
  /** In the order of the axis, such as the months of a year. No two with the same label. */
  items: Column[];
  format: (value: number) => string;
  /** The word for a value that is null. Use the same one in the table. */
  noValue?: string;
  /** Shown when there are no items. */
  empty?: string;
};

/**
 * Columns that start at zero, for a value over hours, months or years. Put it in a `ChartFigure`, because only the
 * table there has every value. For names that are not in an order, use `BarList`.
 */
export function ColumnChart({ items, format, noValue = NOT_KNOWN, empty = NOTHING }: ColumnChartProps) {
  const box = useRef<HTMLDivElement>(null);
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <>
      {/* It holds the focus outside the slot, because React makes everything in the slot anew at each failure. */}
      <div ref={box} tabIndex={-1} className="outline-none">
        <DrawingSlot
          label={inWords(items, format, noValue)}
          items={items}
          format={format}
          noValue={noValue}
          onLoadAgain={() => box.current!.focus()} // the button goes away
        />
      </div>
      {items.some(({ value }) => value === null) && (
        <p className="mt-2 flex items-center gap-2 text-sm">
          <span aria-hidden className="no-value size-4 shrink-0" />
          {noValue}
        </p>
      )}
    </>
  );
}

function inWords(items: Column[], format: ColumnChartProps["format"], noValue: string): string {
  const missing = items.filter(({ value }) => value === null);
  const values = items.flatMap(({ value }) => value ?? []);
  const [lowest, highest] = [Math.min(...values), Math.max(...values)];
  const at = (value: number) => `${names(items.filter((item) => item.value === value))}, ${format(value)}.`;

  const words = [`Column chart with ${items.length} ${items.length === 1 ? "column" : "columns"}.`];
  if (missing.length > 0) words.push(`${noValue}: ${names(missing)}.`);
  if (values.length === 1) words.push(`The only value: ${at(highest)}`);
  else if (values.length > 1 && lowest === highest) {
    words.push(`${missing.length > 0 ? "The others" : "All"} have the same value: ${format(highest)}.`);
  } else if (values.length > 1) words.push(`Highest: ${at(highest)} Lowest: ${at(lowest)}`);
  return words.join(" ");
}

const LIST = new Intl.ListFormat("en-GB");
const names = (items: Column[]) =>
  items.length > 3 ? `${items.length} columns` : LIST.format(items.map(({ label }) => label));

// Recharts is large, so it comes in its own file and only to a page that shows such a chart.
let drawing = newDrawing();

/** `lazy` never asks twice for a file that did not arrive. So the next try and the next visit get a new one. */
function newDrawing(): ComponentType<DrawingProps> {
  return lazy(() =>
    import("./ColumnDrawing").catch((error: unknown) => {
      drawing = newDrawing();
      throw error;
    }),
  );
}

type DrawingSlotProps = DrawingProps & { label: string; onLoadAgain: () => void };

/** The file of the drawing can be missing, for example with no connection. The rest of the page goes on. */
class DrawingSlot extends Component<DrawingSlotProps, { failed: boolean; Drawing: ComponentType<DrawingProps> }> {
  state = { failed: false, Drawing: drawing };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  loadAgain = () => {
    this.props.onLoadAgain();
    this.setState({ failed: false, Drawing: drawing });
  };

  render() {
    const { label, items, format, noValue } = this.props;
    const { failed, Drawing } = this.state;
    return failed ? (
      <div className="rounded-control bg-amber-soft px-4 py-3 text-amber">
        <p role="status">This chart could not be loaded. The table has the same numbers.</p>
        <Button variant="quiet" className="mt-1 -ml-4 text-amber!" onClick={this.loadAgain}>
          Load the chart again
        </Button>
      </div>
    ) : (
      <div role="img" aria-label={label} className="h-56">
        <Suspense fallback={<div className="size-full animate-pulse rounded-badge bg-blush" />}>
          <Drawing items={items} format={format} noValue={noValue} />
        </Suspense>
      </div>
    );
  }
}
