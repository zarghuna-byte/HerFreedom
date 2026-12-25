import { render, screen } from "@testing-library/react";
import { lazy } from "react";
import { expect, test, vi } from "vitest";

import { MapSlot } from "./MapSlot";

test("the page works while the map file is on its way", async () => {
  const Map = lazy(async () => ({ default: () => <p>The map</p> }));
  render(<MapSlot><Map /></MapSlot>);
  expect(screen.getByRole("status").textContent).toContain("Loading the map");
  expect(await screen.findByText("The map")).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();
});

test("a map file that does not arrive leaves the rest of the page alone", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the failure
  const Map = lazy(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
  render(
    <>
      <p>The list</p>
      <MapSlot><Map /></MapSlot>
    </>,
  );
  expect((await screen.findByRole("status")).textContent).toContain("Loading the map");
  expect(await screen.findByText(/The map could not be loaded/)).toBeDefined();
  expect(screen.getByText("The list")).toBeDefined();
});
