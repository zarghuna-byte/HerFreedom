import { queryOptions } from "@tanstack/react-query";

import { type ApiError, isUnclear, timeLimit } from "../../services/api";
import { loadTrip, type Trip, tripKey } from "../SafetyCheckIn/trip";

/** Her open trip, with the key that Safety Check-in uses. */
export const openTrip = (accountId: string) =>
  queryOptions<Trip | null, ApiError>({
    queryKey: tripKey(accountId),
    queryFn: ({ client }) => loadTrip(client, accountId, timeLimit()),
  });

/** After this error from a request that ends her session. With any other one she is still signed in. */
export const mayBeSignedOut = (error: ApiError) => isUnclear(error) || error.status === 401;
