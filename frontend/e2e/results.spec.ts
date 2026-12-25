/** The checks of `pages.spec.ts` for what a page shows only after somebody has done something. */

import { checkPage, choosePlace, expect, test } from "./test";

test("SafeRoute with routes, with the reasons for one and with its streets", async ({ page }) => {
  await page.goto("/app/route");
  await choosePlace(page, "Start", "University Town");
  await choosePlace(page, "Destination", "Saddar Bazar");
  await page.getByRole("button", { name: "Compare routes" }).click();
  await expect(page.getByRole("heading", { name: "Routes", exact: true })).toBeVisible();
  await checkPage(page);

  const option = page.getByRole("article", { name: "Option A" });
  await option.getByRole("button", { name: "Why am I seeing this?" }).click();
  await expect(page.getByRole("dialog", { name: "Option A" })).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Close" }).click();

  await option.getByText(/^Streets on this route/).click();
  await option.getByRole("radio").first().check();
  await expect(page.getByText("Marked on the map")).toBeVisible();
  await checkPage(page);
});

test("Nearby Help with a list of places", async ({ page }) => {
  await page.goto("/app/help");
  await choosePlace(page, "Or search for a place in Peshawar", "University Town");
  await expect(page.getByText(/places? within 2 km of/)).toBeVisible();
  await page
    .getByRole("article")
    .first()
    .getByRole("button", { name: /on the map$/ })
    .click();
  await expect(page.getByText("Marked on the map:")).toBeVisible();
  await checkPage(page);
});

test("Risk Intelligence with its map", async ({ page }) => {
  await page.goto("/app/risk");
  await page.getByRole("heading", { name: "Map of the groups in Leeds" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("region", { name: /map/i })).toBeVisible();
  await checkPage(page);
});

test("the emergency numbers", async ({ page }) => {
  await page.goto("/app/route");
  await page.getByRole("button", { name: "Emergency", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Emergency numbers" }).getByRole("link", { name: /1122/ })).toBeVisible();
  await checkPage(page);
});

test("the list of more pages on a phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "A wide screen shows all pages beside the content");
  await page.goto("/app/help");
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("dialog", { name: "More pages" })).toBeVisible();
  await checkPage(page);
});

test("the question before she leaves a report that she has not sent", async ({ page, isMobile }) => {
  await page.goto("/app/reports");
  await page.getByRole("radio", { name: "Street harassment" }).check();
  await page.getByText("Show support contacts").click();
  await page.getByLabel("What happened (optional)").fill("Not sent yet");
  await page.getByRole("link", { name: isMobile ? "Help" : "Nearby Help", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Leave this page?" })).toBeVisible();
  await checkPage(page);

  await page.getByRole("button", { name: "Stay" }).click();
  await expect(page.getByLabel("What happened (optional)")).toHaveValue("Not sent yet");
  await checkPage(page);
});
