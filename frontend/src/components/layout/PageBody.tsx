import type { ReactNode } from "react";
import { Outlet } from "react-router";

/** The usual margins and width of a page. The home page goes without, so that its sections can fill the screen. */
export function PageBody({ children = <Outlet /> }: { children?: ReactNode }) {
  return <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">{children}</div>;
}
