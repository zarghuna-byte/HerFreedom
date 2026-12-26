import { useEffect, useRef } from "react";

import type { ApiError } from "../services/api";

/** A button whose failure must reach her, also when she has left its page. `NotDoneNotice` has the words for it. */
export type Press = "stop" | "arrived" | "link" | "delete" | "sign out" | "start" | "ok" | "later" | "position";

/** How a press went. Without an `error` it has worked. */
export type Outcome = { press: Press; accountId: string | undefined; pressedAt: number; error?: ApiError };

const listeners = new Set<(outcome: Outcome) => void>();

/** `NotDoneNotice` uses this once for the whole app. Returns the function that stops it. */
export function onOutcome(listener: (outcome: Outcome) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For the page of a press. While the page is open, it says itself what failed, so that goes no further. */
export function useTellOutcome() {
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  return (outcome: Outcome) => {
    if (outcome.error && isOpen.current) return;
    for (const listener of listeners) listener(outcome);
  };
}
