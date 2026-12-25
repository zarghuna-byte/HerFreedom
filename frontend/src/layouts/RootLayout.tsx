import { useEffect, useRef } from "react";
import { Outlet, ScrollRestoration, useLocation, useMatches, useNavigation } from "react-router";

/** What `routes.tsx` says about each page. */
export type RouteHandle = {
  title: string;
  /** Whoever has the address can open the page, so search engines and other sites must not get it. */
  secretAddress?: boolean;
};

/** Around both layouts. Tells the browser and screen readers when the page changes. */
export function RootLayout() {
  const { pathname } = useLocation();
  const { title, secretAddress } = useMatches().at(-1)!.handle as RouteHandle;
  const loading = useNavigation().state === "loading";

  useEffect(() => {
    document.title = title.startsWith("SheRoute") ? title : `${title} | SheRoute`;
  }, [title]);

  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return; // the first page, where the browser sets the focus
    shownPath.current = pathname;
    const heading = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main")!;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true }); // ScrollRestoration decides where the page starts
  }, [pathname]);

  return (
    <>
      {secretAddress && (
        <>
          <meta name="robots" content="noindex" />
          {/* Other sites see only which site the request came from. Map tiles need that much. */}
          <meta name="referrer" content="strict-origin" />
        </>
      )}
      {loading && (
        <div role="status" className="fixed inset-x-0 top-0 z-[1200] h-1 animate-pulse bg-berry">
          <span className="sr-only">Loading the page</span>
        </div>
      )}
      <Outlet />
      <ScrollRestoration />
    </>
  );
}
