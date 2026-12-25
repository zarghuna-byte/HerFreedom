import { useEffect, useReducer } from "react";

import { serverNow } from "../services/clock";

const RENEW_MS = 5_000;

/** The time on the server. It goes on while the page is open, and is right again as soon as she comes back to it. */
export function useNow(): number {
  const [, renew] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    const timer = setInterval(renew, RENEW_MS);
    document.addEventListener("visibilitychange", renew);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", renew);
    };
  }, []);
  return serverNow(); // not from the state, because a reply can have corrected the clock since the last step
}
