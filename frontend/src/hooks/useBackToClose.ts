import { use, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { UNSAFE_DataRouterContext } from "react-router";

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
    const below = openEntries.at(-1);
    if (below && !below.close) window.history.back(); // it was closed while the other one was on top
  },
  { capture: true },
);

/**
 * When a page arrives while something is open, the second entry of the page before stays behind it. Whoever comes back
 * from there lands on that entry, and nothing is open on it any more. Without this, the next Back would have no effect.
 */
function leaveUsedEntry(routerIsHere: () => boolean) {
  if (openEntries.length > 0 || !window.history.state?.isSecondEntry || !routerIsHere()) return;
  openEntries.push({ routerIsHere, next: () => leaveUsedEntry(routerIsHere) }); // there can be one more below it
  window.history.back();
}

/**
 * While something is open on top of the page, the phone's Back button closes it and the page stays.
 * For that, the page gets a second entry in the browser's history.
 *
 * A link inside must open its page with the function that this returns: it closes and then runs `next`.
 * Otherwise the new page comes on top of the second entry, and going back takes two steps.
 *
 * `isUnderDialogs` is for what stays under a dialog even when it comes second, as the chat when a tablet is turned.
 */
export function useBackToClose(open: boolean, onClose: () => void, { isUnderDialogs = false } = {}) {
  const close = useEffectEvent(onClose);
  const own = useRef<SecondEntry>(null);
  // Only the router itself knows at any moment which page it shows. `useLocation` is a render behind.
  const { router } = use(UNSAFE_DataRouterContext)!;
  // A page that arrives while it is open needs its own second entry.
  const key = useSyncExternalStore(router.subscribe, () => router.state.location.key);

  useEffect(() => {
    const routerIsHere = () => (window.history.state?.key ?? "default") === router.state.location.key;
    if (!open) return leaveUsedEntry(routerIsHere);
    const entry: SecondEntry = { routerIsHere, close: () => close() };
    // Whatever is still in the list is from a page before. It was closing there when this page arrived.
    if (!window.history.state?.isSecondEntry) openEntries.length = 0;
    window.history.pushState({ ...window.history.state, isSecondEntry: true }, "");
    if (isUnderDialogs) openEntries.unshift(entry);
    else openEntries.push(entry);
    own.current = entry;
    return () => {
      const place = openEntries.indexOf(entry);
      if (place === -1) return; // the Back button has closed it
      if (!window.history.state?.isSecondEntry) return void openEntries.splice(place, 1); // a new page has arrived
      // It was closed in another way, so the second entry has to go too. Under another one it has to wait.
      entry.close = undefined;
      if (entry === openEntries.at(-1)) window.history.back();
    };
  }, [open, key, router, isUnderDialogs]);

  return (next: () => void) => {
    if (own.current && openEntries.includes(own.current)) own.current.next = next;
    onClose();
  };
}
