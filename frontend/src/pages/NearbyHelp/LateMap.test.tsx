import { act, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { renderApp, stubGeolocation, stubMe } from "../../test-utils";

const file = vi.hoisted(() => {
  let arrive = () => {};
  const arrives = new Promise<void>((resolve) => (arrive = resolve));
  return { arrives, arrive };
});
vi.mock("./NearbyMap", async (importOriginal) => {
  await file.arrives;
  return importOriginal();
});

test("a map that arrives after a rough position shows the whole circle", async () => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  const browser = stubGeolocation();
  stubMe("guest");
  const { user } = renderApp("/app/help");
  await user.click(await screen.findByRole("button", { name: "Use my location" }));
  act(() => browser.answer({ lat: 53.8, lon: -1.55 }, 15_000));

  file.arrive();
  const map = await screen.findByRole("region", { name: "Map of nearby help" }, { timeout: 5000 });
  const zooms = () => [...map.querySelectorAll<HTMLImageElement>("img.leaflet-tile")].map(({ src }) => src.split("/")[3]);
  await vi.waitFor(() => expect(zooms()).toContain("10"));
  vi.restoreAllMocks();
});
