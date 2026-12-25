import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import type { Circle } from "react-leaflet";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import LeedsMap from "./LeedsMap";

type CircleProps = ComponentProps<typeof Circle>;
const drawn = vi.hoisted(() => [] as unknown[]);
// jsdom cannot draw the shapes of Leaflet, so this keeps what each circle was asked to be.
vi.mock("react-leaflet", async (original) => ({
  ...(await original<typeof import("react-leaflet")>()),
  Circle: ({ children, ...props }: CircleProps & { children?: ReactNode }) => {
    drawn.push(props);
    return <div data-testid="circle">{children}</div>;
  },
  Tooltip: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const GROUPS = [
  { number: 1, latitude: 53.806, longitude: -1.527, radius_m: 1300, collisions: 1221, severity: [] },
  { number: 2, latitude: 53.9, longitude: -1.381, radius_m: 3300, collisions: 159, severity: [] },
];

beforeEach(() => {
  drawn.length = 0;
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  };
});

const show = () =>
  render(
    <MemoryRouter>
      <LeedsMap groups={GROUPS} className="h-72" />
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
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query === "(min-width: 1024px)" }));
  const { container } = show();
  const pictures = [...container.querySelectorAll<HTMLImageElement>("img.leaflet-tile")].map(({ src }) => src);
  expect(pictures).toContainEqual(expect.stringContaining(middle));
});
