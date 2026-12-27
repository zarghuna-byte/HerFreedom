import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { stubServer } from "../../test-server";
import { renderApp } from "../../test-utils";

test("privacy explains research provenance separately from account data", async () => {
  stubServer(null);
  renderApp("/app/settings");
  const section = await screen.findByRole("heading", { name: "Research data & privacy" });
  const text = section.parentElement?.parentElement?.textContent ?? "";
  expect(text).toContain("ONS and DfT harassment and transport safety findings are published survey aggregates");
  expect(text).toContain("STATS19 is police-recorded injury road-collision data");
  expect(text).toContain("not joined to account profiles");
  expect(text).toContain("OpenStreetMap map tiles are requested by your browser");
  expect(text).toContain("Rumi is a fixed-response research assistant");
  expect(text).not.toMatch(/Leeds|community reports|trip links|saved routes/i);
});

test("guest settings provide account access and research privacy information", async () => {
  stubServer(null);
  renderApp("/app/settings");
  expect(await screen.findByRole("link", { name: /sign in/i })).toBeDefined();
  expect(await screen.findByRole("heading", { name: "Research data & privacy" })).toBeDefined();
});
