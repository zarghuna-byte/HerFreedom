import { queryOptions } from "@tanstack/react-query";

import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

export type Trip = components["schemas"]["CurrentTripOut"];
export type TripWithLink = components["schemas"]["TripWithLinkOut"];
export type Contact = components["schemas"]["ContactOut"];

/** The delete dialog for contacts in Settings asks for the open trip with the same key. */
export const tripKey = (accountId: string) => ["trips", accountId, "current"];

/**
 * Her open trip, or null. With `enabled: false` a page reads only what Safety Check-in has in memory. It needs the
 * function too: the last user of a query sets it for all, and with `skipToken` Check-in could not load again.
 */
export const tripQuery = (accountId: string) =>
  queryOptions<Trip | null, ApiError>({
    queryKey: tripKey(accountId),
    queryFn: ({ signal }) => api.get("/api/trips/current", { signal }),
  });

/** For links to the sign-in pages, which send her back here. */
export const FROM_HERE = { from: "/app/check-in" };
