import { act, screen, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { renderApp, stubGeolocation, stubMe } from "../../test-utils";

const file = vi.hoisted(() => {
  let fail = () => {};
  const arrives = new Promise<void>((_, reject) => (fail = () => reject(new TypeError("Failed to fetch"))));
  return { arrives, fail };
});
vi.mock("./NearbyMap", () => file.arrives);

test("while there is no map, the page does not tell her to press on it", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  onTestFinished(() => report.mockRestore());
  const browser = stubGeolocation();
  stubMe("guest");
  const { user } = renderApp("/app/help");
  await screen.findByRole("heading", { level: 1, name: "Nearby Help" });
  const main = within(screen.getByRole("main"));

  const withoutMap = async () => {
    // Its place stays free, so nothing moves when the map arrives. `invisible` hides it from everybody.
    expect(main.getByText("You can also press on the map.").className).toContain("invisible");
    await user.click(main.getByRole("button", { name: "Use my location" }));
    act(() => browser.fail(1));
    const message = main.getByText(/does not share your position/).textContent;
    expect(message).toContain("Search for a place instead.");
    expect(message).not.toContain("press on the map");
  };
  expect(await main.findByText("Loading the map")).toBeDefined();
  await withoutMap();
  file.fail();
  expect(await main.findByText(/The map could not be loaded/)).toBeDefined();
  expect(main.getByRole("button", { name: "Load the map again" })).toBeDefined();
  await withoutMap();
});
