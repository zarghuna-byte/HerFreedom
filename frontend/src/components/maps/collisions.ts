import { queryOptions } from "@tanstack/react-query";

import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

/** Past road collisions. Nothing here needs Leaflet, so the filters and the legend work without a map. */

type MapCollisions = components["schemas"]["MapCollisions"];

export type Severity = 1 | 2 | 3;
export type Collision = { id: number; lat: number; lon: number; year: number; severity: Severity };
export type CollisionFilters = { year: number | null; severities: Severity[] };

export const SEVERITIES: Severity[] = [1, 2, 3];
export const SEVERITY_WORDS: Record<Severity, string> = { 1: "Fatal", 2: "Serious", 3: "Slight" };
export const ALL_COLLISIONS: CollisionFilters = { year: null, severities: SEVERITIES };

export const collisionsQuery = queryOptions<MapCollisions, ApiError>({
  queryKey: ["map-collisions"],
  queryFn: ({ signal }) => api.get("/api/map/collisions", { signal, isLarge: true }),
  staleTime: Infinity, // a finished period
  meta: { public: true },
});

/** The API sends columns, because there are thousands of rows. */
export function collisionsOf(data: MapCollisions | undefined, { year, severities }: CollisionFilters): Collision[] {
  if (!data) return [];
  return data.lat.flatMap((lat, id) => {
    const one = { id, lat, lon: data.lon[id]!, year: data.year[id]!, severity: data.severity[id] as Severity };
    return (year === null || one.year === year) && severities.includes(one.severity) ? [one] : [];
  });
}

/** "2 fatal, 5 serious, 40 slight", without what is not there. */
export function severitiesInWords(collisions: Pick<Collision, "severity">[]): string {
  return SEVERITIES.map((severity) => [collisions.filter((one) => one.severity === severity).length, severity] as const)
    .filter(([count]) => count > 0)
    .map(([count, severity]) => `${count} ${SEVERITY_WORDS[severity].toLowerCase()}`)
    .join(", ");
}
