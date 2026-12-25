import type { components } from "./api-types";

export type Point = components["schemas"]["Point"];

export type Bounds = { west: number; south: number; east: number; north: number };

/** The area SheRoute covers. A test compares it with `PESHAWAR_BBOX` in `backend/geo/area.py`. */
export const PESHAWAR: Bounds = { west: 71.38, south: 33.93, east: 71.66, north: 34.07 };

export function isInside({ lat, lon }: Point, { west, south, east, north }: Bounds): boolean {
  return west <= lon && lon <= east && south <= lat && lat <= north;
}
