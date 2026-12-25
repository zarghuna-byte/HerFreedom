import { type ReactNode, useRef } from "react";
import { Outlet } from "react-router";

import { buttonClass } from "../common/Button";

/** The skip link, then the navigation, then the page. */
export function Main({ children, className }: { children: ReactNode; className: string }) {
  const mainRef = useRef<HTMLElement>(null);
  return (
    <>
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault(); // the address stays as it is
          mainRef.current!.focus();
        }}
        className={`${buttonClass("secondary")} fixed! top-2 left-2 z-[1200] not-focus:sr-only`}
      >
        Skip to main content
      </a>
      {children}
      <main ref={mainRef} id="main" tabIndex={-1} className={`outline-none ${className}`}>
        <Outlet />
      </main>
    </>
  );
}
