import type { ReactNode } from "react";

import { CoverageLine } from "./CoverageLine";

type EmptyStateProps = {
  title: string;
  /** Why there is nothing here. No data never means lower risk, so say so where it could be read that way. */
  children?: ReactNode;
  /** What the user can do next, usually a `Button`. */
  action?: ReactNode;
};

export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-start gap-3 py-4">
      <CoverageLine coverage={0} className="h-5! w-30! stroke-berry" />
      <p className="font-heading text-xl font-semibold">{title}</p>
      {children && <div className="max-w-prose">{children}</div>}
      {action}
    </div>
  );
}
