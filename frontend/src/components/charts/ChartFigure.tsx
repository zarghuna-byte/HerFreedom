import { type ReactNode, useId, useState } from "react";

import { Button } from "../common/Button";
import { Icon } from "../common/Icon";
import { DataTable } from "./DataTable";

type ChartFigureProps = {
  title: string;
  /** A `Tooltip` after the title, when it needs one. */
  help?: ReactNode;
  /** What is counted, where and when, in one short line. */
  about: string;
  /** What the chart shows, in words. */
  text?: ReactNode;
  /** Every number of the chart, as text. See `DataTable`. Without rows there is no button for it. */
  table: { columns: string[]; rows: string[][] };
  /** The chart. */
  children: ReactNode;
};

/** A chart with its title, its meaning in words, and the same numbers in a table behind a button. */
export function ChartFigure({ title, help, about, text, table, children }: ChartFigureProps) {
  const titleId = useId();
  const [showsTable, setShowsTable] = useState(false);
  return (
    <figure aria-labelledby={titleId}>
      <div className="flex items-center gap-2 wrap-break-word">
        <h3 id={titleId} className="text-lg">
          {title}
        </h3>
        {help}
      </div>
      <p className="text-sm">{about}</p>
      {text && <p className="mt-3">{text}</p>}
      <div className="mt-5">{children}</div>
      {table.rows.length > 0 && (
        <>
          <Button
            variant="quiet"
            aria-expanded={showsTable}
            className="mt-2 -ml-2 px-2! wrap-normal"
            onClick={() => setShowsTable(!showsTable)}
          >
            <Icon name="chevron" className={showsTable ? "rotate-180" : ""} />
            <span>
              All numbers in a table<span className="sr-only">: {title}</span>
            </span>
          </Button>
          {showsTable && <DataTable caption={`${title}. ${about}`} captionHidden {...table} />}
        </>
      )}
    </figure>
  );
}
