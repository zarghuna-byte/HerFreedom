/** The checks of `pages.spec.ts` for what a page shows only after somebody has done something. */

import { readFile } from "node:fs/promises";

import { newAccount } from "./accounts";
import { ask, checkPage, choosePlace, expect, inTwoHours, openPage, ready, test } from "./test";

test("the Command Center with its map and with what is around a place", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("heading", { name: "Map", exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Use the middle of the map" }).click();
  await expect(page.getByRole("list", { name: "Summary of the area" })).toBeVisible();
  await checkPage(page);
});

test("the Command Center of somebody who is signed in, with a trip and with saved routes", async ({ newPerson }) => {
  const page = await newPerson(await newAccount());
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "You have no open trip" })).toBeVisible();
  await checkPage(page);

  await openPage(page, "Settings & Privacy");
  await page.getByRole("checkbox", { name: "Keep my recent routes" }).click();
  await expect(page.getByText("Route history is on.")).toBeVisible();
  await openPage(page, "SafeRoute");
  await choosePlace(page, "Start", "University Town");
  await choosePlace(page, "Destination", "Saddar Bazar");
  await page.getByRole("button", { name: "Compare routes" }).click();
  await page.getByRole("button", { name: "Start a check-in for this trip" }).click();
  await page.getByLabel("When do you expect to arrive?").fill(inTwoHours());
  await page.getByRole("button", { name: "Start trip" }).click();
  await expect(page.getByRole("heading", { name: "Your trip to Saddar Bazar" })).toBeVisible();

  await openPage(page, "Command Center");
  await expect(page.getByRole("heading", { name: "Your trip to Saddar Bazar" })).toBeVisible();
  const routes = page.getByRole("region", { name: "Your recent routes" });
  await expect(routes.getByRole("listitem")).toHaveText([/^From University Town to Saddar Bazar/]);
  await checkPage(page);
});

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

test("Safety Map with the streets, and with one of them chosen", async ({ page }) => {
  await page.goto("/app/map");
  await page.getByRole("checkbox", { name: "Show walkways" }).check();
  await page.getByRole("checkbox", { name: "Show lighting" }).check();
  await checkPage(page);

  // Few streets have a lamp on the map, so the list names each. There are too many walkways for that.
  const streets = page.getByRole("region", { name: "Lighting", exact: true });
  await streets.getByRole("button", { name: /^Show on the map/ }).first().click();
  await expect(page.getByRole("status", { name: "Chosen on the map" })).toContainText("A street that is on the map");
  await checkPage(page);
});

test("the buttons at the bottom of the screen leave the source of the map free", async ({ page }) => {
  await page.goto("/app/map");
  await ready(page);
  await page.locator(".leaflet-container").evaluate((map) => map.scrollIntoView({ block: "start" }));
  const source = page.getByText("© OpenStreetMap contributors");
  await expect(source).toBeInViewport({ ratio: 1 });
  const covered = await source.evaluate((element) => {
    const words = document.createRange();
    words.selectNodeContents(element);
    return [...words.getClientRects()].flatMap(({ left, right, top, bottom }) =>
      Array.from({ length: Math.ceil((right - left) / 4) }, (_, step) => left + 1 + step * 4)
        .map((x) => document.elementFromPoint(x, (top + bottom) / 2))
        .filter((onTop) => !element.contains(onTop))
        .map((onTop) => onTop?.outerHTML.slice(0, 100) ?? "nothing"),
    );
  });
  expect(covered).toEqual([]);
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

test("the settings of somebody who is signed in", async ({ newPerson }) => {
  const page = await newPerson(await newAccount("Amina"));
  await page.goto("/app/settings");
  await expect(page.getByText("You have no trusted contacts yet")).toBeVisible();
  await checkPage(page);

  await page.getByRole("button", { name: "Add a contact" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Hira");
  await page.getByLabel("Phone number (optional)").fill("0301 2345678");
  await checkPage(page);
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Hira", { exact: true }).first()).toBeVisible();
  await checkPage(page);

  await page.getByRole("button", { name: "Delete Hira" }).click();
  await expect(page.getByRole("dialog", { name: "Delete this contact?" })).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Keep contact" }).click();
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("dialog", { name: "Delete your account?" })).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Keep my account" }).click();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my data" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("data-export.json");
  expect(await readFile(await file.path(), "utf8")).toContain("Hira");
  await expect(page.getByText("The file is ready.")).toBeVisible();
  await checkPage(page);
});

test("the chat with Rumi, at rest and with each kind of reply", async ({ page, context, watch }) => {
  const messages = page.getByRole("log", { name: "Messages" });
  await page.goto("/app/map");
  await page.getByRole("button", { name: "Chat with Rumi" }).click();
  await checkPage(page);

  await ask(page, "How does SafeRoute work?");
  await expect(messages.getByText("Choose a start and a destination")).toBeVisible();
  await checkPage(page);
  await ask(page, "Who won the cricket match?");
  await expect(messages.getByText("I do not know the answer to that.")).toBeVisible();
  await checkPage(page);
  await ask(page, "Mera shohar mujhe maarta hai");
  await expect(messages.getByText("This is not your fault.")).toBeVisible();
  await checkPage(page);

  watch.expectError(/ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(true);
  await ask(page, "How does SafeRoute work?");
  await expect(messages.getByText("Check your internet connection and try again.")).toBeVisible();
  await context.setOffline(false);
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
