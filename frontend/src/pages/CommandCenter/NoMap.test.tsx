import { screen, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { renderApp, stubMe } from "../../test-utils";
import { FACILITIES, GROUPS, hotspots, incidents } from "../SafetyMap/fixtures";
import { MANY } from "./fixtures";

const file = vi.hoisted(() => {
  let fail = () => {};
  const arrives = new Promise<void>((_, reject) => (fail = () => reject(new TypeError("Failed to fetch"))));
  return { arrives, fail };
});
vi.mock("../../components/maps/CityMap", () => file.arrives);

test("without the file of the map, the rest of the page works and no word says that there is one", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  onTestFinished(() => report.mockRestore());
  stubMe("guest");
  const guest = { detail: { code: "sign_in_required", message: "Please sign in first." } };
  const answers: Record<string, object> = {
    "/api/dashboard/summary": MANY,
    "/api/map/incidents": incidents(),
    "/api/map/hotspots": hotspots(GROUPS),
    "/api/map/facilities": FACILITIES,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url) =>
      url === "/api/auth/me" ? Response.json(guest, { status: 401 }) : Response.json(answers[String(url)]),
    ),
  );
  renderApp("/app");
  await screen.findByRole("heading", { level: 1, name: "Command Center" }, { timeout: 5000 });
  const section = within(screen.getByRole("region", { name: "Map" }));

  const everythingWithoutMap = async () => {
    expect(await section.findByText(/The API counts the reports\./)).toBeDefined();
    expect(section.queryByText(/each group has a letter/)).toBeNull();
    expect(await section.findByText(/in the lists of the Safety Map/)).toBeDefined();
    expect(section.queryByRole("button", { name: /middle of the map/ })).toBeNull();
    expect(section.queryByText(/^Press on the map/)?.checkVisibility?.() ?? false).toBe(false);
    expect(section.getByRole("link", { name: "Open the Safety Map" })).toBeDefined();
    expect(await screen.findByText("The API counts 36 reports.")).toBeDefined();
  };
  expect(await section.findByText("Loading the map")).toBeDefined();
  await everythingWithoutMap();
  file.fail();
  expect(await section.findByText(/The map could not be loaded/)).toBeDefined();
  await everythingWithoutMap();
});
