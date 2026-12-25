import { QueryClient } from "@tanstack/react-query";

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
