import { useSyncExternalStore } from "react";

import { serverNow, toServerTime } from "../services/clock";
import { whenOf } from "../services/karachi-time";
import { onEachStep } from "./useNow";

/** After this time she can be somewhere else, and a position is not called hers any more. */
const OLD_MS = 10 * 60_000;

/**
 * For a position that her device found, with its `foundAt`. Null as long as it is new. After that, the time to show
 * with it, such as "09:21" or "09:21 yesterday". The page is drawn again only when these words change.
 */
export function useEarlierTime(foundAt: number | null): string | null {
  return useSyncExternalStore(onEachStep, () =>
    foundAt !== null && Date.now() - foundAt >= OLD_MS ? whenOf(toServerTime(foundAt), serverNow()) : null,
  );
}
