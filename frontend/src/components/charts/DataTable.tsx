import { NOTHING } from "./format";
import { TableScroll } from "./TableScroll";

type DataTableProps = {
  /** What the table holds, also for screen readers. */
  caption: string;
  /** For a table with the same words above it already. */
  captionHidden?: boolean;
  /** The names of the columns. The first one is for the names of the rows. */
  columns: string[];
  /**
   * Each row starts with its name, which no other row has. The numbers are ready to read. For a value that is
   * missing, write the word that the chart has, such as "Not known" or "Hidden", and never a zero or nothing.
   */
  rows: string[][];
  /** Shown in place of the table when there are no rows. */
  empty?: string;
};

/** Names on the left, numbers on the right. */
export function DataTable({ caption, captionHidden = false, columns, rows, empty = NOTHING }: DataTableProps) {
  return (
    <div>
      {/* Outside the part that scrolls, or it would be cut off. Screen readers get the one in the table. */}
      {!captionHidden && (
        <p aria-hidden className="pb-1 font-semibold">
          {caption}
        </p>
      )}
      {rows.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <TableScroll aria-label={caption}>
          <table className="w-full text-sm wrap-normal">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className="border-b border-rose py-2 pl-3 text-right align-bottom font-semibold first:pl-0 first:text-left"
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, ...numbers]) => (
                <tr key={name} className="border-b border-blush last:border-0">
                  <th scope="row" className="py-2 text-left font-normal">
                    {name}
                  </th>
                  {numbers.map((number, i) => (
                    <td key={i} className="py-2 pl-3 text-right whitespace-nowrap tabular-nums">
                      {number}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
