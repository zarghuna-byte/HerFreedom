import { use, useEffect, useEffectEvent, useRef } from "react";
import { UNSAFE_DataRouterContext, useLocation } from "react-router";

type SecondEntry = {
  /** Whether the router shows the page that the browser is on. */
  routerIsHere: () => boolean;
  close?: () => void;
  /** Runs when the browser has left this entry. */
  next?: () => void;
};

/** One for each thing that is open, such as the emergency numbers over Rumi's chat. The last one is on top. */
const openEntries: SecondEntry[] = [];

// The router must not see a step between the entries of its page, because it would stop loading the
// next page. It must see the step if that next page has arrived in the meantime. The browser calls the
// listeners in the order they were added, and this file loads before the router starts.
window.addEventListener(
  "popstate",
  (event) => {
    const entry = openEntries.pop();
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
  const own = useRef<SecondEntry>(null);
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
    openEntries.push(entry);
    own.current = entry;
    return () => {
      const place = openEntries.indexOf(entry);
      if (place === -1) return; // the Back button has closed it
      if (!window.history.state?.isSecondEntry) return void openEntries.splice(place, 1); // a new page has arrived
      // It was closed in another way, so the second entry has to go too. Under another one it has to wait.
      entry.close = undefined;
      if (entry === openEntries.at(-1)) window.history.back();
    };
  }, [open, key, router]);

  return (next: () => void) => {
    if (own.current && openEntries.includes(own.current)) own.current.next = next;
    onClose();
  };
}
