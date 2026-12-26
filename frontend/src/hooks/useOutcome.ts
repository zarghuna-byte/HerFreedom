import { useEffect, useRef } from "react";

import type { ApiError } from "../services/api";

/** A button whose failure must reach her, also when she has left its page. `NotDoneNotice` has the words for it. */
export type Press = "stop" | "arrived" | "link" | "delete" | "sign out" | "start" | "ok" | "later" | "position";

/** How a press went. Without an `error` it has worked. */
export type Outcome = {
  press: Press;
  accountId: string | undefined;
  /** The trip that the press was for. */
  tripId?: string;
  pressedAt: number;
  error?: ApiError;
};

/** The reply to a deletion got lost. The dialog says this, and the notice when the dialog is gone with her session. */
export const MAY_BE_DELETED = "Your account may already be deleted. If you can still sign in, it is not deleted.";

const listeners = new Set<(outcome: Outcome) => void>();

/** `NotDoneNotice` uses this once for the whole app. Returns the function that stops it. */
export function onOutcome(listener: (outcome: Outcome) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const tell = (outcome: Outcome) => listeners.forEach((listener) => listener(outcome));

/** Time to notice a failure on the page and to read it. */
export const READ_MS = 5_000;

/**
 * For the page of a press. While the page is open, it says itself what failed, so that goes no further. But a failure
 * that came shortly before she left goes on: on a slow network, the page stays for a while after her click on a link.
 */
export function useTellOutcome() {
  const isOpen = useRef(true);
  const shown = useRef(new Map<Press, { outcome: Outcome; since: number }>());
  useEffect(() => {
    const failures = shown.current;
    isOpen.current = true;
    return () => {
      isOpen.current = false;
      for (const { outcome, since } of failures.values()) if (Date.now() - since < READ_MS) tell(outcome);
    };
  }, []);
  return (outcome: Outcome) => {
    shown.current.delete(outcome.press);
    if (outcome.error && isOpen.current) shown.current.set(outcome.press, { outcome, since: Date.now() });
    else tell(outcome);
  };
}
