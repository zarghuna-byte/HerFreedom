import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { forgetTrip } from "../SafetyCheckIn/kept";
import { type Trip, tripKey } from "../SafetyCheckIn/trip";

/** Her open trip, with the key that Safety Check-in uses. */
export const openTrip = (accountId: string) =>
  queryOptions<Trip | null, ApiError>({
    queryKey: tripKey(accountId),
    queryFn: () => api.get("/api/trips/current", { signal: timeLimit() }),
  });

/**
 * For the two requests that end her session. Her trip goes when she presses, whatever the reply says. After a clear
 * refusal she is still signed in, so it is loaded again: the other pages say when her arrival time has passed.
 */
export const forgetsTrip = (client: QueryClient, accountId: string) => ({
  onMutate: () => forgetTrip(client),
  onError: (error: ApiError) => {
    if (!isUnclear(error)) void client.prefetchQuery(openTrip(accountId));
  },
});
