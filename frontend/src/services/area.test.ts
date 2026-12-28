import { expect, test } from "vitest";

// Made with `snap_to_cell` in `backend/geo/area.py`. A backend test checks the same file.
import vectors from "../content/cell-vectors.json";
import { cellBounds, snapToCell } from "./area";

test.each(vectors)("$point.lat, $point.lon has the same cell as in the backend", ({ point, centre }) => {
  expect(snapToCell(point)).toEqual(centre);
  expect(snapToCell(centre)).toEqual(centre);
});

test("a cell reaches half its size to each side of the centre", () => {
  const [[south, west], [north, east]] = cellBounds({ lat: 53.80125, lon: -1.54625 });
  expect([south, west, north, east].map((degrees) => Number(degrees.toFixed(6)))).toEqual([53.8, -1.5475, 53.8025, -1.545]);
});
