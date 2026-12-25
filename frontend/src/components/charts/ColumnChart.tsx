import { Component, lazy, type ReactNode, Suspense } from "react";

// Recharts is large, so it comes in its own file and only to a page that shows such a chart.
const ColumnDrawing = lazy(() => import("./ColumnDrawing"));

export type Column = {
  label: string;
  /** For the axis, where there is little room. */
  short: string;
  value: number;
};

type ColumnChartProps = {
  /** In the order of the axis, such as the months of a year. At least one, and no two with the same label. */
  items: Column[];
  format: (value: number) => string;
};

/**
 * Columns that start at zero, for a value over hours, months or years. Put it in a `ChartFigure`, because only the
 * table there has every value. For names that are not in an order, use `BarList`.
 */
export function ColumnChart({ items, format }: ColumnChartProps) {
  return (
    <DrawingBoundary>
      <div role="img" aria-label={inWords(items, format)} className="h-56">
        <Suspense fallback={<div className="size-full animate-pulse rounded-badge bg-blush" />}>
          <ColumnDrawing items={items} format={format} />
        </Suspense>
      </div>
    </DrawingBoundary>
  );
}

function inWords(items: Column[], format: ColumnChartProps["format"]): string {
  const highest = items.reduce((a, b) => (b.value > a.value ? b : a));
  const lowest = items.reduce((a, b) => (b.value < a.value ? b : a));
  return (
    `Column chart with ${items.length} ${items.length === 1 ? "column" : "columns"}. ` +
    `Highest: ${highest.label}, ${format(highest.value)}. Lowest: ${lowest.label}, ${format(lowest.value)}.`
  );
}

/** The file of the drawing can be missing, for example with no connection. The rest of the page goes on. */
class DrawingBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
        This chart could not be loaded. The table has the same numbers.
      </p>
    );
  }
}
