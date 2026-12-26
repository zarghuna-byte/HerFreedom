import { screen, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { renderApp, stubMe } from "../../test-utils";
import { FACILITIES, GROUPS, hotspots, incidents, SADDAR, SUMMARY } from "./fixtures";

const file = vi.hoisted(() => {
  let fail = () => {};
  const arrives = new Promise<void>((_, reject) => (fail = () => reject(new TypeError("Failed to fetch"))));
  return { arrives, fail };
});
vi.mock("../../components/maps/CityMap", () => file.arrives);

test("without the file of the map, the lists and the summary have everything", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  onTestFinished(() => report.mockRestore());
  stubMe("guest");
  const answers: Record<string, object> = {
    "/api/map/incidents": incidents(),
    "/api/map/hotspots": hotspots(GROUPS),
    "/api/map/facilities": FACILITIES,
    "/api/map/area-summary": SUMMARY,
    "/api/places/search": [SADDAR],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url) => {
      const answer = answers[String(url).split("?")[0]!];
      if (!answer) throw new TypeError("Failed to fetch");
      return Response.json(answer);
    }),
  );
  const { user } = renderApp("/app/map");
  await screen.findByRole("heading", { level: 1, name: "Safety Map" });
  const main = within(screen.getByRole("main"));

  const everythingWithoutMap = async () => {
    expect(await main.findByText(/^2 reports in a square/)).toBeDefined();
    expect(main.getByText(/^Group A/)).toBeDefined();
    expect(main.getByText(/^2 groups of reports are in the list\./)).toBeDefined();
    expect(main.getByText("Tehkal Police Station")).toBeDefined();
    // Nothing here leads to a map that is not there.
    expect(main.queryByRole("button", { name: /on the map|middle of the map/ })).toBeNull();
    expect(getComputedStyle(main.getByText(/press on the map/)).visibility).toBe("hidden"); // only keeps its place
  };
  expect(await main.findByText("Loading the map")).toBeDefined();
  await everythingWithoutMap();
  file.fail();
  expect(await main.findByText(/The map could not be loaded/)).toBeDefined();
  await everythingWithoutMap();

  await user.type(main.getByRole("combobox", { name: /Search for a place/ }), "saddar");
  await user.click(await main.findByRole("option", { name: /^Saddar/ }));
  expect(await main.findByText("The API found 2 medical places.")).toBeDefined();
});
