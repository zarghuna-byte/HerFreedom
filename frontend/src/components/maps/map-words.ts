import type { components } from "../../services/api-types";
import { distance, type Point } from "../../services/area";
import { monthInWords, type PublicReport } from "../../services/reports";
import type { Selected } from "./details";
import type { MapFacility } from "./FacilityMarkers";

/** What the map and its list say about the same things. Nothing here needs Leaflet. */

export type Hotspot = components["schemas"]["Hotspot"];

/** Always next to a group. */
export const PATTERN_NOTE = "A pattern in reports, not proof that a place is dangerous.";

/** The reports of one cell of about 250 m. A report has no exact place, so the map shows the whole cell. */
export type Square = { cell: Point; reports: PublicReport[] };

export const samePoint = (a: Point, b: Point) => a.lat === b.lat && a.lon === b.lon;

/** In the order of the reports, so the square with the newest report is first. */
export function squaresOf(reports: PublicReport[]): Square[] {
  const squares = new Map<string, Square>();
  for (const report of reports) {
    const key = `${report.cell.lat},${report.cell.lon}`;
    const square = squares.get(key) ?? { cell: report.cell, reports: [] };
    square.reports.push(report);
    squares.set(key, square);
  }
  return [...squares.values()];
}

export const countOfReports = (count: number) => `${count} ${count === 1 ? "report" : "reports"}`;

/** "2 reports in a square about 300 m from Lady Reading Hospital" */
export const squareInWords = ({ cell, reports }: Square, facilities: MapFacility[]) =>
  `${countOfReports(reports.length)} in a square ${whereIs(cell, facilities)}`;

/** "Group A, about 300 m from City Hospital: 22 reports, January 2026 to May 2026". The letter is on the map too. */
export const groupInWords = (group: Hotspot, index: number, facilities: MapFacility[]) =>
  `Group ${groupLetter(index)}, ${whereIs(group.centre, facilities)}: ${groupFacts(group)}`;

export const groupLetter = (index: number) => String.fromCharCode(65 + index);

/** The number and the dates of a group. `short` is for the small label on the map. */
export function groupFacts({ count, first_month, last_month }: Hotspot, short = false): string {
  const month = short ? shortMonth : monthInWords;
  const months = first_month === last_month ? month(first_month) : `${month(first_month)} to ${month(last_month)}`;
  return `${countOfReports(count)}, ${months}`;
}

const shortFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const shortMonth = (isoDate: string) => shortFormat.format(new Date(isoDate)).replace("Sept", "Sep");

/**
 * "about 300 m from Lady Reading Hospital": a point has no address, and numbers do not tell her where it is. In steps
 * of 100 m, so that nobody reads a square as the place itself.
 */
export function whereIs(point: Point, facilities: MapFacility[]): string {
  let nearest: MapFacility | null = null;
  let metres = Infinity;
  for (const facility of facilities) {
    const away = facility.name ? metresBetween(point, facility) : Infinity;
    if (away < metres) [nearest, metres] = [facility, away];
  }
  if (!nearest) return `at latitude ${point.lat.toFixed(5)}, longitude ${point.lon.toFixed(5)}`;
  // The two marks keep a name in Urdu from mixing up the order of the words around it.
  const name = /[\u0590-\u08ff]/.test(nearest.label) ? `\u2068${nearest.label}\u2069` : nearest.label;
  return `about ${distance(Math.max(100, Math.round(metres / 100) * 100))} from ${name}`;
}

/** Where a place is, when its name does not tell which one it is: it has none, or another place has the same. */
export function whichPlace(place: MapFacility, facilities: MapFacility[]): string | null {
  const others = facilities.filter(({ label }) => label !== place.label);
  return place.name && others.length === facilities.length - 1 ? null : whereIs(place, others);
}

/** Exact enough inside one city. */
export function metresBetween(a: Point, b: Point): number {
  const metresPerDegree = 111_320;
  const width = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return metresPerDegree * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * width);
}

/**
 * What she chose, with the reports and the letter that it has now: both can change when the page loads the reports
 * again. Null when it is gone.
 */
export function asOfNow(selected: Selected, squares: Square[], groups: Hotspot[]): Selected | null {
  if (selected.kind === "square") {
    const square = squares.find(({ cell }) => samePoint(cell, selected.square.cell));
    return square ? { kind: "square", square } : null;
  }
  if (selected.kind === "group") {
    const index = groups.findIndex(({ centre }) => samePoint(centre, selected.group.centre));
    return index === -1 ? null : { kind: "group", group: groups[index]!, index };
  }
  return selected;
}
