import type { HTMLAttributes } from "react";

import "./TableScroll.css";

/** The box around a table that can be too wide. It scrolls by itself, also with the keyboard. Give it a name. */
export function TableScroll(props: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} role="region" tabIndex={0} className="table-scroll relative overflow-x-auto rounded-badge" />;
}
