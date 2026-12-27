import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { type Circle, type CircleMarker, useMap } from "react-leaflet";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import LeedsMap from "./LeedsMap";
import type { MlResults } from "./study";

type CircleProps = ComponentProps<typeof Circle>;
type MarkerProps = ComponentProps<typeof CircleMarker>;
const drawn = vi.hoisted(() => [] as unknown[]);
const maps = vi.hoisted(() => [] as ReturnType<typeof useMap>[]);
// jsdom cannot draw the shapes of Leaflet, so this keeps what each circle was asked to be.
vi.mock("react-leaflet", async (original) => ({
  ...(await original<typeof import("react-leaflet")>()),
  Circle: ({ children, ...props }: CircleProps & { children?: ReactNode }) => {
    drawn.push(props);
    maps.push(useMap());
    return <div data-testid="circle">{children}</div>;
  },
  CircleMarker: ({ children, ...props }: MarkerProps & { children?: ReactNode }) => {
    drawn.push(props);
    maps.push(useMap());
    return <div data-testid="record-marker">{children}</div>;
  },
  Tooltip: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const GROUPS = [
  { number: 1, latitude: 53.806, longitude: -1.527, radius_m: 1300, collisions: 1221, severity: [] },
  { number: 2, latitude: 53.9, longitude: -1.381, radius_m: 3300, collisions: 159, severity: [] },
];

beforeEach(() => {
  drawn.length = 0;
  maps.length = 0;
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  };
});

const show = (
  groups: MlResults["hotspots"]["groups"] = GROUPS,
  records: import("../../services/api-types").components["schemas"]["CollisionRecord"][] = [],
) =>
  render(
    <MemoryRouter>
      <LeedsMap groups={groups} records={records} className="h-72" />
    </MemoryRouter>,
  );

test("each group is a circle as wide as its radius, with its number, and there are no pins", () => {
  const { container } = show();
  expect(screen.getAllByTestId("circle").map((circle) => circle.textContent)).toEqual(["1", "2"]);
  expect(drawn.slice(-2)).toMatchObject([
    { center: [53.806, -1.527], radius: 1300, bubblingMouseEvents: false },
    { center: [53.9, -1.381], radius: 3300, bubblingMouseEvents: false },
  ]);
  expect(container.querySelector(".leaflet-marker-icon")).toBeNull();
  expect(container.textContent).not.toMatch(/peshawar/i);
});

test.each([
  ["a phone", false, "/10/507/329.png"],
  ["a wide screen", true, "/11/1015/659.png"],
])("the map opens on Leeds, on %s", (_, matches, middle) => {
  // The width is in rem, as in the style sheet. So with large text, the map is a small one here too.
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query === "(min-width: 64rem) and (min-height: 680px)" }));
  const { container } = show();
  const pictures = [...container.querySelectorAll<HTMLImageElement>("img.leaflet-tile")].map(({ src }) => src);
  expect(pictures).toContainEqual(expect.stringContaining(middle));
});

test("on a phone, each circle of the study is whole and no zoom button covers it", () => {
  const { groups }: MlResults["hotspots"] = JSON.parse(
    readFileSync(`${import.meta.dirname}/../../../../data/processed/ml_results.json`, "utf8"),
  ).hotspots;
  // The map on a phone that is 360 px wide. The buttons end 52 px from the right and 104 px from the top.
  const [width, height] = [326, 382];
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
  show(groups);
  const map = maps.at(-1)!;
  for (const { number, latitude, longitude, radius_m } of groups) {
    const { x, y } = map.latLngToContainerPoint([latitude, longitude]);
    const radius = y - map.latLngToContainerPoint([latitude + radius_m / 111_000, longitude]).y;
    expect(Math.min(x, width - x, y, height - y), `group ${number} is whole`).toBeGreaterThan(radius);
    const fromButtons = Math.hypot(Math.max(width - 52 - x, 0), Math.max(y - 104, 0));
    expect(fromButtons, `group ${number} is not under a button`).toBeGreaterThan(radius);
  }
});

test("actual unusual collision records appear as distinct map markers", () => {
  show(GROUPS, [{
    collision_index: "collision-2025-1",
    collision_year: 2025,
    latitude: 53.81,
    longitude: -1.55,
    local_authority_ons_district: "E08000035",
    collision_severity: 2,
    hour: 8,
    month: 1,
    speed_limit: 30,
    light_conditions: 1,
    weather_conditions: 1,
    road_surface_conditions: 1,
    urban_or_rural_area: 1,
    number_of_vehicles: 2,
    is_anomaly: true,
    hotspot_cluster: null,
  }]);
  expect(screen.getByTestId("record-marker").textContent).toBe("Unusual record · 2025");
  expect(drawn.at(-1)).toMatchObject({ center: [53.81, -1.55], radius: 5 });
});
