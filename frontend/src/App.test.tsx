import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { renderApp, stubMe } from "./test-utils";

test("the home page shows the name", async () => {
  stubMe("guest");
  renderApp("/");
  expect(await screen.findByRole("heading", { level: 1 })).toBeDefined();
  expect(screen.getByRole("link", { name: "SheRoute home page" })).toBeDefined();
  expect(document.title).toBe("SheRoute: Compare journeys in Leeds and decide for yourself");
});
