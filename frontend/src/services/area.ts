import type { components } from "./api-types";

export type Point = components["schemas"]["Point"];

export type Bounds = { west: number; south: number; east: number; north: number };

/** The area SheRoute covers. A test compares it with `PESHAWAR_BBOX` in `backend/geo/area.py`. */
export const PESHAWAR: Bounds = { west: 71.38, south: 33.93, east: 71.66, north: 34.07 };

export function isInside({ lat, lon }: Point, { west, south, east, north }: Bounds): boolean {
  return west <= lon && lon <= east && south <= lat && lat <= north;
}

const CELL_DEGREES = 0.0025; // about 250 m

/**
 * The centre of the cell that holds the point. A report has only this, never the point itself. The same rule as
 * `snap_to_cell` in `backend/geo/area.py`. At the edge of Peshawar the centre can lie outside the area.
 */
export function snapToCell({ lat, lon }: Point): Point {
  const centre = (degrees: number) => Number(((Math.floor(degrees / CELL_DEGREES) + 0.5) * CELL_DEGREES).toFixed(5));
  return { lat: centre(lat), lon: centre(lon) };
}

/** The south-west and the north-east corner of the cell with this centre, as Leaflet takes them. */
export function cellBounds({ lat, lon }: Point): [[number, number], [number, number]] {
  const half = CELL_DEGREES / 2;
  return [
    [lat - half, lon - half],
    [lat + half, lon + half],
  ];
}
