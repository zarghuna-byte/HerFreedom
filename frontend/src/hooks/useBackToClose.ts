import { useEffect, useEffectEvent } from "react";
import { useLocation } from "react-router";

type SecondEntry = {
  /** The router's number for the page, or nothing in a test without the browser's history. */
  page: number | undefined;
  close?: () => void;
};

let onTop: SecondEntry | null = null;

// The router must not see these steps, because it would stop loading the next page. The browser calls
// the listeners in the order they were added, and this file loads before the router starts.
window.addEventListener(
  "popstate",
  (event) => {
    const entry = onTop;
    onTop = null;
    if (entry && window.history.state?.idx === entry.page) event.stopImmediatePropagation();
    entry?.close?.();
  },
  { capture: true },
);

/**
 * While something is open on top of the page, the phone's Back button closes it and the page stays.
 * For that, the page gets a second entry in the browser's history.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const close = useEffectEvent(onClose);
  const { key } = useLocation(); // a page that arrives while it is open needs its own second entry

  useEffect(() => {
    if (!open) return;
    const page = window.history.state;
    const entry: SecondEntry = { page: page?.idx, close: () => close() };
    window.history.pushState({ ...page, isSecondEntry: true }, "");
    onTop = entry;
    return () => {
      if (onTop !== entry) return; // the Back button has closed it
      if (!window.history.state?.isSecondEntry) return void (onTop = null); // a new page has arrived
      // It was closed in another way, so the second entry has to go too.
      entry.close = undefined;
      window.history.back();
    };
  }, [open, key]);
}
