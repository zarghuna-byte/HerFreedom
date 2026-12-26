import { notifyManager, QueryClient } from "@tanstack/react-query";

// All parts of a page hear of a change at once. By default they hear of it after a `setTimeout`, and until then a part
// that draws itself again for another reason is ahead: the trip of the next person stood beside the name of the one before.
notifyManager.setScheduler(queueMicrotask);

/** The rules for every request that a page makes through TanStack Query. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Ask even when the browser says it is offline. Otherwise the request waits without an end
        // and the page never learns why.
        networkMode: "always",
        refetchOnReconnect: true,
        // Fail at once, so that the user sees the reason and a "Try again" button.
        retry: false,
      },
      mutations: { networkMode: "always" },
    },
  });
}
