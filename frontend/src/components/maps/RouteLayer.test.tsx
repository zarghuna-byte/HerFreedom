import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import type { Point } from "../../services/area";
import { BaseMap } from "./BaseMap";
import { FacilitySign } from "./facility-types";
import { letterPoints, type MapRoute, RouteLayer } from "./RouteLayer";

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  return () => vi.restoreAllMocks();
});

const at = (lat: number, lon: number): Point => ({ lat, lon });
const [START, FORK, MEET, END] = [at(53.8, -1.55), at(53.8, -1.54), at(53.8, -1.52), at(53.8, -1.51)];

/** A and B share the first and the last street. Between them, each goes its own way. C shares nothing. */
const A: MapRoute = { id: "A", segments: [{ geometry: [START, FORK] }, { geometry: [FORK, at(53.81, -1.53), MEET] }, { geometry: [MEET, END] }] };
const B: MapRoute = { id: "B", segments: [{ geometry: [START, FORK, at(53.79, -1.53), MEET, END] }] };
const C: MapRoute = { id: "C", segments: [{ geometry: [START, at(53.78, -1.53), END] }] };

function renderLayer(props: Partial<ComponentProps<typeof RouteLayer>> = {}) {
  const onPick = vi.fn();
  const element = (more: typeof props = {}) => (
    <MemoryRouter>
      <BaseMap label="Map of the test" onPick={onPick}>
        <RouteLayer routes={[A, B, C]} selectedId="A" selectedSegment={null} {...props} {...more} />
      </BaseMap>
    </MemoryRouter>
  );
  const { rerender } = render(element());
  const map = screen.getByRole("region", { name: "Map of the test" });
  const lines = (route: string) => [...map.querySelectorAll<SVGPathElement>(`path.route-${route}`)];
  return {
    map: within(map),
    onPick,
    update: (more: typeof props) => rerender(element(more)),
    line: (route: string) => lines(route)[0]!,
    /** The invisible wide lines that take the presses, in the order of the segments. */
    presses: (route: string) => [...map.querySelectorAll<SVGPathElement>(`path.press-${route}`)],
    drawn: () => [...map.querySelectorAll("path[class*='route-']")].map((path) => /route-(\w)/.exec(path.getAttribute("class")!)![1]),
  };
}

test("each route has its own letter, its own pattern and its own colour", () => {
  const { line, map } = renderLayer();
  const lines = ["A", "B", "C"].map(line);
  expect(new Set(lines.map((path) => path.getAttribute("stroke-dasharray"))).size).toBe(3);
  expect(new Set(lines.map((path) => /stroke-(plum|berry-strong|rose)/.exec(path.getAttribute("class")!)![0])).size).toBe(3);
  for (const id of ["A", "B", "C"]) expect(map.getByLabelText(`Option ${id}`).textContent).toBe(id);
});

test("a letter is a square and a place is a circle, so B and the H of a hospital are not alike", () => {
  const { map } = renderLayer();
  for (const id of ["A", "B", "C"]) expect(map.getByText(id).parentElement!.className).toMatch(/rounded-\[8px\]!/);
  expect(renderToString(<FacilitySign type="hospital" />)).toMatch(/\brounded-full\b/);
});

test("the signs do not grow with the text, or they would cover each other and miss their points", () => {
  const { map } = renderLayer();
  const letter = map.getByText("A");
  expect(letter.className).toMatch(/text-\[\d+px\]/);
  expect(letter.parentElement!.className).toContain("[--spacing:4px]"); // what `size-9` and the icons count in
});

test("no line has a colour that means good, careful or bad on the other pages", () => {
  renderLayer();
  for (const path of document.querySelectorAll("path[class]")) {
    expect(path.getAttribute("class")).not.toMatch(/mint|amber|red/);
  }
});

test("the chosen route is on top, and the others stay on the map", () => {
  const { drawn, map, update } = renderLayer({ onSelect: () => {} });
  expect(drawn().sort()).toEqual(["A", "B", "C"]);
  expect(drawn().at(-1)).toBe("A");
  expect(map.getByLabelText("Option A").getAttribute("aria-pressed")).toBe("true");
  update({ selectedId: "B" });
  expect(drawn().sort()).toEqual(["A", "B", "C"]);
  expect(drawn().at(-1)).toBe("B");
  expect(map.getByLabelText("Option A").getAttribute("aria-pressed")).toBe("false");
  expect(map.getByLabelText("Option B").getAttribute("aria-pressed")).toBe("true");
});

test("a press on a street tells which one it is, and does not choose a point on the map", () => {
  const onSelect = vi.fn();
  const { map, onPick, presses } = renderLayer({ onSelect });
  expect(presses("A")).toHaveLength(3);
  fireEvent.click(presses("A")[1]!, { clientX: 200, clientY: 100 });
  expect(onSelect).toHaveBeenLastCalledWith("A", 1);
  fireEvent.click(map.getByRole("button", { name: "Option C" }));
  expect(onSelect).toHaveBeenLastCalledWith("C", null);
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(onPick).not.toHaveBeenCalled();
});

test("without `onSelect`, a press on a line is a press on the map", () => {
  const { line, map, onPick, presses, update } = renderLayer({ onSelect: () => {} });
  update({ onSelect: undefined });
  expect(presses("A")).toEqual([]);
  fireEvent.click(line("A"), { clientX: 200, clientY: 100 });
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(map.queryByRole("button", { name: /^Option/ })).toBeNull();
  expect(map.getAllByRole("img", { name: /^Option/ })).toHaveLength(3);
});

test("the chosen street has a mark of its own", () => {
  const { update } = renderLayer();
  const mark = () => document.querySelectorAll("path.street-mark");
  expect(mark()).toHaveLength(0);
  update({ selectedSegment: 1 });
  expect(mark()).toHaveLength(1);
});

/** As on a map: `scale` pixels for one degree. */
const pixels = (scale: number) => (point: Point) => ({ x: point.lon * scale, y: point.lat * scale });
const apart = (scale: number, one: Point, two: Point) => Math.hypot(one.lon - two.lon, one.lat - two.lat) * scale;

test("a letter is where its route is alone, also when the shared street is cut in other places", () => {
  const [a, b] = letterPoints([A, B], [START, END], pixels(10_000));
  expect(a!.lat).toBeGreaterThan(53.8);
  expect(b!.lat).toBeLessThan(53.8);
});

test("a letter keeps away from the start and the destination", () => {
  const alone: MapRoute = { id: "A", segments: [{ geometry: [START, FORK, MEET, END] }] };
  expect(letterPoints([alone], [START, END], pixels(10_000))[0]!.lon).toBeCloseTo(-1.53);
});

test("when two routes differ only close to the start, their letters go where there is room for both", () => {
  const shared = [-1.546, -1.54, -1.53, -1.52, -1.51].map((lon) => at(53.8, lon));
  const over: MapRoute = { id: "A", segments: [{ geometry: [START, at(53.802, -1.548), ...shared] }] };
  const under: MapRoute = { id: "B", segments: [{ geometry: [START, at(53.798, -1.548), ...shared] }] };
  const signs = [START, END, ...letterPoints([over, under], [START, END], pixels(5_000))];
  for (const [index, sign] of signs.entries()) {
    for (const other of signs.slice(index + 1)) expect(apart(5_000, sign, other)).toBeGreaterThanOrEqual(44);
  }
});

test("a route that shares every street still gets its letter on its line", () => {
  const part: MapRoute = { id: "B", segments: [{ geometry: [START, FORK] }] };
  expect(letterPoints([A, part], [], pixels(10_000))[1]).toEqual(at(53.8, -1.545));
});
