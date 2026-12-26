import { useEffect, useRef } from "react";
import { Outlet, ScrollRestoration, useLocation, useMatches, useNavigation } from "react-router";

import { RumiProvider } from "../components/chatbot/RumiProvider";
import { EmergencyProvider } from "../components/common/EmergencyPanel";
import { NotDoneNotice } from "../components/common/NotDoneNotice";
import { useAccountChecks } from "../hooks/useMe";
import { useOtherTabs } from "../hooks/useOtherTabs";

/** What `routes.tsx` says about each page. */
export type RouteHandle = {
  title: string;
  /** Whoever has the address can open the page, so search engines and other sites must not get it. */
  secretAddress?: boolean;
};

/**
 * Around both layouts. Tells the browser and screen readers when the page changes. Holds what must not
 * stop when one layout replaces the other: the emergency panel, the chat with Rumi and the checks of the account.
 */
export function RootLayout() {
  useAccountChecks();
  useOtherTabs();
  const { pathname, hash } = useLocation();
  const { title, secretAddress } = useMatches().at(-1)!.handle as RouteHandle;
  const loading = useNavigation().state === "loading";

  useEffect(() => {
    document.title = title.startsWith("SheRoute") ? title : `${title} | SheRoute`;
  }, [title]);

  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return; // the first page, where the browser sets the focus
    shownPath.current = pathname;
    if (document.querySelector('[aria-modal="true"]')) return; // an open dialog keeps the focus
    // A page that opened at one of its parts has already moved the focus there.
    if (hash && document.getElementById(hash.slice(1))?.contains(document.activeElement)) return;
    const heading = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main")!;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true }); // ScrollRestoration decides where the page starts
  }, [pathname, hash]);

  return (
    <EmergencyProvider>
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
      <NotDoneNotice />
      <RumiProvider>
        <Outlet />
      </RumiProvider>
      <ScrollRestoration />
    </EmergencyProvider>
  );
}
