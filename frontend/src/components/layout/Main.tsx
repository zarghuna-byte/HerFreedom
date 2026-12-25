import { type ReactNode, useRef } from "react";
import { Outlet } from "react-router";

import { buttonClass } from "../common/Button";

type MainProps = {
  children: ReactNode;
  className: string;
  /** Shown above every page. */
  top?: ReactNode;
};

/** The skip link, then the navigation, then the page. */
export function Main({ children, className, top }: MainProps) {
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
        {top}
        <Outlet />
      </main>
    </>
  );
}
