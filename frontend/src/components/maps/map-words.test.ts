import { expect, test } from "vitest";

import type { PublicReport } from "../../services/reports";
import { groupInWords, metresBetween, squareInWords, squaresOf, whereIs, whichPlace } from "./map-words";

const report = (id: string, lat: number, values: Partial<PublicReport> = {}): PublicReport => ({
  id,
  category: "other",
  cell: { lat, lon: 71.50125 },
  month: "2026-11",
  time_band: "night",
  verification: "unverified",
  ...values,
});
const place = (label: string, lat: number, name: string | null = label) =>
  ({ id: label, type: "hospital", name, label, lat, lon: 71.50125 }) as const;

test("reports of the same cell are one square, and the newest is first", () => {
  const squares = squaresOf([report("new", 34.01125), report("other", 34.00125), report("old", 34.01125)]);
  expect(squares.map(({ reports }) => reports.map(({ id }) => id))).toEqual([["new", "old"], ["other"]]);
  expect(squareInWords(squares[1]!, [])).toBe("1 report in a square at latitude 34.00125, longitude 71.50125");
});

test("a point is described by the closest place that has a name", () => {
  const point = { lat: 34.0, lon: 71.50125 };
  const far = place("Far Hospital", 34.02);
  expect(whereIs(point, [far, place("Near Hospital", 34.003), place("Clinic (no name on the map)", 34.001, null)])).toBe(
    "about 300 m from Near Hospital",
  );
  expect(whereIs(point, [far])).toBe("about 2.2 km from Far Hospital");
  // Never closer than it can know.
  expect(whereIs(point, [place("Same Spot", 34.0)])).toBe("about 100 m from Same Spot");
  expect(whereIs(point, [place("ہسپتال", 34.0)])).toBe("about 100 m from \u2068ہسپتال\u2069");
});

test("distances are right in both directions", () => {
  const here = { lat: 34.0, lon: 71.5 };
  expect(metresBetween(here, { lat: 34.01, lon: 71.5 })).toBeCloseTo(1113, -1);
  expect(metresBetween(here, { lat: 34.0, lon: 71.51 })).toBeCloseTo(923, -1);
});

test("a place says where it is only when its name does not tell which one it is", () => {
  const one = place("City Hospital", 34.0);
  const other = { ...place("City Hospital", 34.02), id: "other" };
  const nameless = place("Hospital (no name on the map)", 34.001, null);
  const market = place("Market", 34.003);
  const all = [one, other, nameless, market];
  expect(whichPlace(market, all)).toBeNull();
  // Never "about 2 km from City Hospital", which is its own name.
  expect(whichPlace(one, all)).toBe("about 300 m from Market");
  expect(whichPlace(other, all)).toBe("about 1.9 km from Market");
  expect(whichPlace(nameless, all)).toBe("about 100 m from City Hospital");
});

test("a group names its place, its number and its months", () => {
  const group = { centre: { lat: 34, lon: 71.5 }, radius_m: 300, count: 40, categories: {}, time_bands: {} };
  const near = [place("Near Hospital", 34.003)];
  expect(groupInWords({ ...group, first_month: "2026-01", last_month: "2026-11" }, 0, near)).toBe(
    "Group A, about 400 m from Near Hospital: 40 reports, January 2026 to November 2026",
  );
  expect(groupInWords({ ...group, first_month: "2026-09", last_month: "2026-09" }, 1, [])).toBe(
    "Group B, at latitude 34.00000, longitude 71.50000: 40 reports, September 2026",
  );
});
