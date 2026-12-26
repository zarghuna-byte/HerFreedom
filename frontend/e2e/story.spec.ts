import { randomUUID } from "node:crypto";

import { moderator, newEmail, PASSWORD } from "./accounts";
import { ask, checkPage, choosePlace, expect, inTwoHours, openPage, ready, test } from "./test";

/**
 * The runs of this test take turns with the time of day, as in `reports.spec.ts`. The places and the month are not
 * those of that test, so that a square has only the reports of this one.
 */
const REPORTS = {
  phone: { place: "Hayatabad", bands: ["Evening", "Morning"] },
  desktop: { place: "Gulbahar Park", bands: ["Night", "Afternoon"] },
};

/** The ten steps are those of the blueprint, section 15, "How we will know SheRoute is complete". */
test("the whole story of a visitor, in the ten steps of the blueprint", async ({ page, newPerson }, info) => {
  await test.step("1. She opens the landing page and meets Rumi", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Every journey deserves to feel safer." })).toBeVisible();
    await expect(page.getByRole("img", { name: "Rumi, the SheRoute guide, waves" })).toBeInViewport({ ratio: 0.5 });
  });

  await test.step("2. She understands what SheRoute does", async () => {
    await page.getByRole("link", { name: "How It Works" }).first().click();
    const steps = page.getByRole("region", { name: "How SheRoute works" });
    await expect(steps.getByRole("heading", { level: 2 })).toBeInViewport();
    await expect(steps.getByRole("heading", { level: 3 })).toHaveText([
      "Choose your destination",
      "Explore routes and safety information",
      "Make an informed travel decision",
    ]);
  });

  await test.step("3. She enters the application", async () => {
    await page.getByRole("link", { name: "Explore SheRoute" }).first().click();
    await expect(page).toHaveURL("/app");
    await expect(page.getByRole("heading", { level: 1, name: "Command Center" })).toBeVisible();
    const numbers = page.getByRole("region", { name: "Peshawar in public data" });
    await expect(numbers.getByRole("heading", { level: 3 }).first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Where to next?" }).getByRole("link")).toHaveCount(3);
  });

  const { place, bands } = REPORTS[info.project.name as keyof typeof REPORTS];
  const band = bands[info.repeatEachIndex % bands.length]!;
  const day = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const month = new Date(day).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const line = `Poor lighting, ${month}, ${band.toLowerCase()}. Unverified.`;
  // Also while the list is closed, because it is then in the page all the same.
  const onMap = page.getByRole("region", { name: "Reports", exact: true }).getByRole("article").filter({ hasText: line });

  await test.step("4. She explores the safety map of the city", async () => {
    await page.getByRole("link", { name: "Open the Safety Map" }).click();
    await expect(page.getByRole("region", { name: "Safety map of Peshawar" })).toBeVisible();
    await expect(page.getByText("An empty part of the map does not mean lower risk.").first()).toBeVisible();
    await choosePlace(page, "Search for a place in Peshawar", place);
    await expect(page.getByText(`Marked on the map: ${place}`)).toBeVisible();
    await ready(page);
    await expect(onMap).toHaveCount(0);
  });

  await test.step("5. She enters a destination in SafeRoute", async () => {
    await openPage(page, "SafeRoute");
    await choosePlace(page, "Start", "University Town");
    await choosePlace(page, "Destination", "Saddar Bazar");
    await page.getByRole("button", { name: "Compare routes" }).click();
  });

  await test.step("6. She compares the routes and understands the indicators", async () => {
    await expect(page.getByRole("heading", { name: "Routes", exact: true })).toBeVisible();
    await expect(page.getByRole("article", { name: "Option A" })).toBeVisible();
    await page.getByRole("article", { name: "Option B" }).getByRole("button", { name: "Why am I seeing this?" }).click();
    const reasons = page.getByRole("dialog", { name: "Option B" });
    await expect(reasons.getByRole("heading", { name: "How complete the data is" })).toBeVisible();
    await reasons.getByRole("button", { name: "Close" }).click();
  });

  await test.step("7. She looks for public places nearby", async () => {
    await openPage(page, "Nearby Help");
    await choosePlace(page, "Or search for a place in Peshawar", "University Town");
    await expect(page.getByText(/places? within 2 km of/)).toBeVisible();
    await expect(page.getByRole("article").first()).toBeVisible();
  });

  await test.step("8. She sends a report, and it is on the map after a moderator has approved it", async () => {
    const words = `No lamp works here, report ${randomUUID()}`;
    await openPage(page, "Community Reports");
    await page.getByRole("radio", { name: "Poor lighting" }).check();
    await choosePlace(page, "Search for a place in Peshawar", place);
    await expect(page.getByText(`Chosen: the square around ${place}`)).toBeVisible();
    await page.getByLabel("Day", { exact: true }).fill(day);
    await page.getByRole("radio", { name: band }).check();
    await page.getByLabel("What happened (optional)").fill(words);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: "Your report was sent" })).toBeVisible();

    const reviewer = await newPerson(moderator);
    await reviewer.goto("/app/moderation");
    const report = reviewer.getByRole("article", { name: "Poor lighting" }).filter({ hasText: words });
    await report.getByRole("button", { name: "Approve as unverified" }).click();
    await expect(reviewer.getByRole("region", { name: "Your last decision" }).getByText(words)).toBeVisible();

    await openPage(page, "Safety Map");
    await page.getByText(/^\d+ squares? with reports/).click();
    await onMap.getByRole("button", { name: /^Show on the map/ }).click();
    await expect(page.getByRole("status", { name: "Chosen on the map" }).getByText(line)).toBeInViewport();
    await expect(page.getByRole("region", { name: "Safety map of Peshawar" })).toBeInViewport({ ratio: 0.9 });
    await expect(page.getByText(words)).toHaveCount(0);
    await checkPage(page);
  });

  await test.step("9. She registers, and tries the voluntary check-in for a trip", async () => {
    await openPage(page, "Safety Check-in");
    await page.getByRole("link", { name: "Create an account" }).click();
    await page.getByLabel("Name").fill("Amina");
    await page.getByLabel("Email address").fill(newEmail());
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/app/check-in");
    await choosePlace(page, "Where are you going?", "Saddar Bazar");
    await page.getByLabel("When do you expect to arrive?").fill(inTwoHours());
    await expect(page.getByRole("checkbox", { name: "Share this trip with a link" })).not.toBeChecked();
    await page.getByRole("button", { name: "Start trip" }).click();
    await expect(page.getByRole("heading", { name: "Your trip to Saddar Bazar" })).toBeVisible();
    await page.getByRole("button", { name: "I'm OK" }).click();
    await expect(page.getByText("Your check-in is saved. Nobody else sees this check-in.")).toBeVisible();
    await page.getByRole("button", { name: "I've arrived" }).click();
    await expect(page.getByText("Your trip to Saddar Bazar has ended.")).toBeVisible();
  });

  await test.step("10. She asks Rumi questions and gets explanations", async () => {
    await page.getByRole("button", { name: "Chat with Rumi" }).click();
    const messages = page.getByRole("log", { name: "Messages" });
    await ask(page, "Is this route safe?");
    await expect(messages.getByText("SheRoute cannot tell you that a street or an area is safe.")).toBeInViewport();
    await messages.getByRole("button", { name: "What does this safety score mean?" }).click();
    await expect(messages.getByText("SheRoute does not give a safety score")).toBeInViewport();
    await ask(page, "How can I report an incident?");
    await messages.getByRole("link", { name: "Community Reports" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Community Reports" })).toBeInViewport();
  });
});
