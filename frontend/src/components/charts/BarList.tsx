import type { ReactNode } from "react";

import { NOT_KNOWN, NOTHING } from "./format";

/** Null when there is no number to show. It gets a word and no bar. Never write 0 for it. */
type Value = number | null;

type BarListProps = {
  /** Names the list, when a figure has more than one. */
  label?: string;
  /**
   * `note` is a few words beside the name, such as how sure the value is. `compareWith` is the second value of a
   * line. Give `names` with it.
   */
  items: { label: string; note?: string; value: Value; compareWith?: Value }[];
  /** What the two values of a line are. */
  names?: { value: string; compareWith: string };
  format: (value: number) => string;
  /** The value at the end of the line, such as 1 for a score. Without it, the longest bar fills the line. */
  max?: number;
  /** The word for a value that is null. Use the same one in the table. */
  noValue?: string;
  /** Shown when there are no items. */
  empty?: string;
};

/** Bars that lie down, for names that are too long for `ColumnChart`. Every value is written, so it needs no axis. */
export function BarList({ label, items, names, format, max, noValue = NOT_KNOWN, empty = NOTHING }: BarListProps) {
  if (items.length === 0) return <p>{empty}</p>;
  const end = max ?? Math.max(...items.flatMap(({ value, compareWith }) => [value ?? 0, compareWith ?? 0]));
  const line = { format, end, showsEnd: max !== undefined, noValue };
  return (
    // Two columns where there is much room, because very long bars are hard to compare.
    <div className="@container">
      <ul aria-label={label} className="-mb-4 @2xl:columns-2 @2xl:gap-10">
        {items.map((item) => {
          const name = (
            <>
              {item.label}
              {item.note && <span className="text-sm font-normal"> ({item.note})</span>}
            </>
          );
          return (
            <li key={item.label} className="break-inside-avoid pb-4">
              {names ? (
                <>
                  <p className="font-semibold">{name}</p>{" "}
                  <Line name={names.value} value={item.value} {...line} />{" "}
                  <Line name={names.compareWith} value={item.compareWith ?? null} second {...line} />
                </>
              ) : (
                <Line name={name} value={item.value} {...line} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type LineProps = {
  name: ReactNode;
  value: Value;
  /** The other colour. The name says which value it is, the colour only helps. */
  second?: boolean;
  format: (value: number) => string;
  end: number;
  showsEnd: boolean;
  noValue: string;
};

function Line({ name, value, second = false, format, end, showsEnd, noValue }: LineProps) {
  return (
    <>
      <span className={`flex flex-wrap items-baseline gap-x-3 text-sm ${second ? "mt-1" : ""}`}>
        <span className="min-w-0 wrap-anywhere">{name}</span>{" "}
        <span className="ml-auto font-semibold tabular-nums">{value === null ? noValue : format(value)}</span>
      </span>
      {value !== null && (
        <span aria-hidden className={`mt-1 block h-3 rounded-r-[4px] ${showsEnd ? "bg-blush" : ""}`}>
          <span
            data-testid="bar"
            style={{ width: `${end > 0 ? (Math.max(value, 0) / end) * 100 : 0}%` }}
            className={`block h-full rounded-r-[4px] forced-colors:bg-[CanvasText] ${second ? "bg-plum" : "bg-berry"} ${value > 0 ? "min-w-0.5" : ""}`}
          />
        </span>
      )}
    </>
  );
}
