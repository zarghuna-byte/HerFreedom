import type { components } from "../../services/api-types";

export type RouteFacts = components["schemas"]["RouteFacts"];

/**
 * The comparison that is on the screen, so that Rumi can answer from it. SafeRoute sets it and takes it away again. It
 * holds numbers and no place: neither her start nor her destination goes to the chat.
 */
let onScreen: RouteFacts | null = null;

export const routeOnScreen = () => onScreen;
export const showRouteToRumi = (facts: RouteFacts | null) => void (onScreen = facts);
