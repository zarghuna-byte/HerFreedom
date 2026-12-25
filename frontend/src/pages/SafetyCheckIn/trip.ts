import type { components } from "../../services/api-types";

export type Trip = components["schemas"]["CurrentTripOut"];
export type TripWithLink = components["schemas"]["TripWithLinkOut"];
export type Contact = components["schemas"]["ContactOut"];

/** The delete dialog for contacts in Settings asks for the open trip with the same key. */
export const tripKey = (accountId: string) => ["trips", accountId, "current"];

/** For links to the sign-in pages, which send her back here. */
export const FROM_HERE = { from: "/app/check-in" };
