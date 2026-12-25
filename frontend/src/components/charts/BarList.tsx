type BarListProps = {
  /** Names the list, when a figure has more than one. */
  label?: string;
  /** `compareWith` is the second value of a line. Give `names` with it. */
  items: { label: string; value: number; compareWith?: number }[];
  /** What the two values of a line are. */
  names?: { value: string; compareWith: string };
  format: (value: number) => string;
  /** The value at the end of the line, such as 1 for a score. Without it, the longest bar fills the line. */
  max?: number;
};

/** Bars that lie down, for names that are too long for `ColumnChart`. Every value is written, so it needs no axis. */
export function BarList({ label, items, names, format, max }: BarListProps) {
  const end = max ?? Math.max(...items.flatMap(({ value, compareWith = 0 }) => [value, compareWith]));
  const line = { format, end, showsEnd: max !== undefined };
  return (
    // Two columns where there is much room, because very long bars are hard to compare.
    <div className="@container">
      <ul aria-label={label} className="-mb-4 @2xl:columns-2 @2xl:gap-10">
        {items.map((item) => (
          <li key={item.label} className="break-inside-avoid pb-4">
            {names ? (
              <>
                <p className="font-semibold">{item.label}</p>{" "}
                <Line name={names.value} value={item.value} {...line} />{" "}
                {item.compareWith !== undefined && (
                  <Line name={names.compareWith} value={item.compareWith} second {...line} />
                )}
              </>
            ) : (
              <Line name={item.label} value={item.value} {...line} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

type LineProps = {
  name: string;
  value: number;
  /** The other colour. The name says which value it is, the colour only helps. */
  second?: boolean;
  format: (value: number) => string;
  end: number;
  showsEnd: boolean;
};

function Line({ name, value, second = false, format, end, showsEnd }: LineProps) {
  return (
    <>
      <span className={`flex flex-wrap items-baseline gap-x-3 text-sm ${second ? "mt-1" : ""}`}>
        <span className="min-w-0 wrap-anywhere">{name}</span>{" "}
        <span className="ml-auto font-semibold tabular-nums">{format(value)}</span>
      </span>
      <span aria-hidden className={`mt-1 block h-3 rounded-r-[4px] ${showsEnd ? "bg-blush" : ""}`}>
        <span
          data-testid="bar"
          style={{ width: `${end > 0 ? (Math.max(value, 0) / end) * 100 : 0}%` }}
          className={`block h-full rounded-r-[4px] forced-colors:bg-[CanvasText] ${second ? "bg-plum" : "bg-berry"} ${value > 0 ? "min-w-0.5" : ""}`}
        />
      </span>
    </>
  );
}
