import type { components } from "./api-types";

export type Point = components["schemas"]["Point"];

export type Bounds = { west: number; south: number; east: number; north: number };

/** The area SheRoute covers. A test compares it with `PESHAWAR_BBOX` in `backend/geo/area.py`. */
export const PESHAWAR: Bounds = { west: 71.38, south: 33.93, east: 71.66, north: 34.07 };

export function isInside({ lat, lon }: Point, { west, south, east, north }: Bounds): boolean {
  return west <= lon && lon <= east && south <= lat && lat <= north;
}

/** In steps of 10 metres and then of 100, because the points on the map are not more exact than that. */
export function distance(metres: number): string {
  if (metres < 995) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  return `${Number((metres / 1000).toFixed(1))} km`;
}
