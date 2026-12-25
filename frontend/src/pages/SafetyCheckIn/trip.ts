import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { forgetPress } from "./press";

export type Trip = components["schemas"]["CurrentTripOut"];
export type TripWithLink = components["schemas"]["TripWithLinkOut"];
export type Contact = components["schemas"]["ContactOut"];

/** The delete dialog for contacts in Settings asks for the open trip with the same key. */
export const tripKey = (accountId: string) => ["trips", accountId, "current"];

/** Null when there is no open trip. A press on "Stop sharing" is over when its trip comes without a link. */
export async function loadTrip(signal: AbortSignal): Promise<Trip | null> {
  const trip = await api.get<Trip | null>("/api/trips/current", { signal });
  if (trip && !trip.share_enabled) forgetPress(trip.id);
  return trip;
}

/** For links to the sign-in pages, which send her back here. */
export const FROM_HERE = { from: "/app/check-in" };
