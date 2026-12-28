import { expect, test } from "vitest";

import type { PublicReport } from "../../services/reports";
import { groupInWords, metresBetween, squareInWords, squaresOf, whereIs, whichPlace } from "./map-words";

const report = (id: string, lat: number, values: Partial<PublicReport> = {}): PublicReport => ({
  id,
  category: "other",
  cell: { lat, lon: -1.54875 },
  month: "2026-11",
  time_band: "night",
  verification: "unverified",
  ...values,
});
const place = (label: string, lat: number, name: string | null = label) =>
  ({ id: label, type: "hospital", name, label, lat, lon: -1.54875 }) as const;

test("reports of the same cell are one square, and the newest is first", () => {
  const squares = squaresOf([report("new", 53.81125), report("other", 53.80125), report("old", 53.81125)]);
  expect(squares.map(({ reports }) => reports.map(({ id }) => id))).toEqual([["new", "old"], ["other"]]);
  expect(squareInWords(squares[1]!, [])).toBe("1 report in a square at latitude 53.80125, longitude -1.54875");
});

test("a point is described by the closest place that has a name", () => {
  const point = { lat: 53.8, lon: -1.54875 };
  const far = place("Far Hospital", 53.82);
  expect(whereIs(point, [far, place("Near Hospital", 53.803), place("Clinic (no name on the map)", 53.801, null)])).toBe(
    "about 300 m from Near Hospital",
  );
  expect(whereIs(point, [far])).toBe("about 2.2 km from Far Hospital");
  // Never closer than it can know.
  expect(whereIs(point, [place("Same Spot", 53.8)])).toBe("about 100 m from Same Spot");
  expect(whereIs(point, [place("ہسپتال", 53.8)])).toBe("about 100 m from \u2068ہسپتال\u2069");
});

test("distances are right in both directions", () => {
  const here = { lat: 53.8, lon: -1.55 };
  expect(metresBetween(here, { lat: 53.81, lon: -1.55 })).toBeCloseTo(1113, -1);
  expect(metresBetween(here, { lat: 53.8, lon: -1.54 })).toBeCloseTo(657, -1);
});

test("a place says where it is only when its name does not tell which one it is", () => {
  const one = place("City Hospital", 53.8);
  const other = { ...place("City Hospital", 53.82), id: "other" };
  const nameless = place("Hospital (no name on the map)", 53.801, null);
  const market = place("Market", 53.803);
  const all = [one, other, nameless, market];
  expect(whichPlace(market, all)).toBeNull();
  // Never "about 2 km from City Hospital", which is its own name.
  expect(whichPlace(one, all)).toBe("about 300 m from Market");
  expect(whichPlace(other, all)).toBe("about 1.9 km from Market");
  expect(whichPlace(nameless, all)).toBe("about 100 m from City Hospital");
});

test("a group names its place, its number and its months", () => {
  const group = { centre: { lat: 53.8, lon: -1.55 }, radius_m: 300, count: 40, categories: {}, time_bands: {} };
  const near = [place("Near Hospital", 53.803)];
  expect(groupInWords({ ...group, first_month: "2026-01", last_month: "2026-11" }, 0, near)).toBe(
    "Group A, about 300 m from Near Hospital: 40 reports, January 2026 to November 2026",
  );
  expect(groupInWords({ ...group, first_month: "2026-09", last_month: "2026-09" }, 1, [])).toBe(
    "Group B, at latitude 53.80000, longitude -1.55000: 40 reports, September 2026",
  );
});
