import { act, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import page from "../index.html?raw";
import contacts from "./content/emergency-contacts.json";
import { fillFirstPage } from "./first-page";
import { stubMe } from "./test-utils";

test("the app takes the place of the first page, so nobody sees or hears it again", async () => {
  stubMe("guest");
  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom cannot scroll
  window.history.replaceState(null, "", "/app/settings");
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(fillFirstPage(page, contacts))![1]!;
  const root = document.getElementById("root")!;
  expect(root.textContent).toContain("SheRoute is loading.");
  expect(screen.getByRole("link", { name: "UK emergency services 999" })).toBeDefined();

  await act(async () => void (await import("./main")));
  expect(await screen.findByRole("button", { name: "Emergency" })).toBeDefined();
  expect(root.textContent).not.toContain("is loading.");
  expect(screen.queryByRole("link", { name: "UK emergency services 999" })).toBeNull();
  expect(screen.getAllByRole("main")).toHaveLength(1);
});
