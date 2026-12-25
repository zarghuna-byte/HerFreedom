import { use, useEffect, useEffectEvent } from "react";
import { UNSAFE_DataRouterContext, useLocation } from "react-router";

type SecondEntry = {
  /** Whether the router shows the page that the browser is on. */
  routerIsHere: () => boolean;
  close?: () => void;
  /** Runs when the page is alone in the history again. */
  next?: () => void;
};

let onTop: SecondEntry | null = null;

// The router must not see a step between the two entries of its page, because it would stop loading the
// next page. It must see the step if that next page has arrived in the meantime. The browser calls the
// listeners in the order they were added, and this file loads before the router starts.
window.addEventListener(
  "popstate",
  (event) => {
    const entry = onTop;
    onTop = null;
    if (entry?.routerIsHere()) event.stopImmediatePropagation();
    entry?.close?.();
    entry?.next?.();
  },
  { capture: true },
);

/**
 * While something is open on top of the page, the phone's Back button closes it and the page stays.
 * For that, the page gets a second entry in the browser's history.
 *
 * A link inside must open its page with the function that this returns: it closes and then runs `next`.
 * Otherwise the new page comes on top of the second entry, and going back takes two steps.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const close = useEffectEvent(onClose);
  const { key } = useLocation(); // a page that arrives while it is open needs its own second entry
  // Only the router itself knows at any moment which page it shows. `useLocation` is a render behind.
  const { router } = use(UNSAFE_DataRouterContext)!;

  useEffect(() => {
    if (!open) return;
    const entry: SecondEntry = {
      routerIsHere: () => (window.history.state?.key ?? "default") === router.state.location.key,
      close: () => close(),
    };
    window.history.pushState({ ...window.history.state, isSecondEntry: true }, "");
    onTop = entry;
    return () => {
      if (onTop !== entry) return; // the Back button has closed it
      if (!window.history.state?.isSecondEntry) return void (onTop = null); // a new page has arrived
      // It was closed in another way, so the second entry has to go too.
      entry.close = undefined;
      window.history.back();
    };
  }, [open, key, router]);

  return (next: () => void) => {
    if (onTop) onTop.next = next;
    onClose();
  };
}
