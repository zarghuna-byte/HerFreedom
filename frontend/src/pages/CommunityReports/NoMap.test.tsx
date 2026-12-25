import { screen, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { renderApp, stubMe } from "../../test-utils";

const file = vi.hoisted(() => {
  let fail = () => {};
  const arrives = new Promise<void>((_, reject) => (fail = () => reject(new TypeError("Failed to fetch"))));
  return { arrives, fail };
});
vi.mock("../../components/maps/CellMap", () => file.arrives);

test("without a map, the form does not ask her to press on it, and keeps what she typed", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  onTestFinished(() => report.mockRestore());
  stubMe("guest");
  const { user } = renderApp("/app/reports");
  await screen.findByRole("heading", { level: 1, name: "Community Reports" });
  const main = within(screen.getByRole("main"));
  const search = main.getByRole<HTMLInputElement>("combobox");
  const text = main.getByRole<HTMLTextAreaElement>("textbox", { name: /^What happened/ });
  await user.type(text, "The lamp is off.");
  await user.type(search, "near me");
  await user.click(main.getByRole("button", { name: "Send report" }));

  const withoutMap = () => {
    // Its place stays free, so nothing moves when the map arrives. `invisible` hides it from everybody.
    expect(main.getByText("You can also press on the map.").className).toContain("invisible");
    expect(main.getByText(/^Choose a place/).textContent).not.toContain("map");
    expect(main.getByText(/finds places by name/).textContent).not.toContain("map");
  };
  expect(main.getByText("Loading the map")).toBeDefined();
  withoutMap();
  file.fail();
  expect(await main.findByText(/The map could not be loaded/)).toBeDefined();
  withoutMap();
  expect(text.value).toBe("The lamp is off.");
  expect(search.value).toBe("near me");
});
