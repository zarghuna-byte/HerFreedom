import { useEffect, useReducer } from "react";

import { serverNow } from "../services/clock";

const RENEW_MS = 5_000;

/** Calls `renew` every few seconds while the page is open, and as soon as she comes back to it. Returns the end of it. */
export function onEachStep(renew: () => void): () => void {
  const timer = setInterval(renew, RENEW_MS);
  document.addEventListener("visibilitychange", renew);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", renew);
  };
}

/** The time on the server. It goes on while the page is open, and is right again as soon as she comes back to it. */
export function useNow(): number {
  const [, renew] = useReducer((times: number) => times + 1, 0);
  useEffect(() => onEachStep(renew), []);
  return serverNow(); // not from the state, because a reply can have corrected the clock since the last step
}
