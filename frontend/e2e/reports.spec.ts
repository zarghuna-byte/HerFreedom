import { randomUUID } from "node:crypto";

import { moderator } from "./accounts";
import { checkPage, choosePlace, expect, ready, test } from "./test";

/**
 * All runs of this test share a server. The public list shows no texts, so runs at the same moment tell their reports
 * apart by the time of day: the phone and the desktop have two each and take turns.
 */
const REPORTS = {
  phone: { place: "University Town", bands: ["Evening", "Morning"] },
  desktop: { place: "Saddar Bazar", bands: ["Night", "Afternoon"] },
};

test("a report from a guest is public after a moderator has approved it", async ({ newPerson }, info) => {
  const { place, bands } = REPORTS[info.project.name as keyof typeof REPORTS];
  const band = bands[info.repeatEachIndex % bands.length]!;
  const words = `The lamps are broken, report ${randomUUID()}`; // the server drops a report that it already has
  const day = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const month = new Date(day).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  const guest = await newPerson();
  await guest.goto("/app/reports");
  const inPublicList = guest
    .getByRole("region", { name: "Approved reports" })
    .getByRole("article", { name: "Poor lighting" })
    .filter({ hasText: `${month}, ${band.toLowerCase()}` });
  await ready(guest);
  const before = await inPublicList.count();
  await guest.getByRole("radio", { name: "Poor lighting" }).check();
  await choosePlace(guest, "Search for a place in Peshawar", place);
  await expect(guest.getByText(`Chosen: the square around ${place}`)).toBeVisible();
  await guest.getByLabel("Day", { exact: true }).fill(day);
  await guest.getByRole("radio", { name: band }).check();
  await guest.getByLabel("What happened (optional)").fill(words);
  await checkPage(guest);
  await guest.getByRole("button", { name: "Send report" }).click();
  await expect(guest.getByRole("heading", { name: "Your report was sent" })).toBeVisible();
  await checkPage(guest);

  const reviewer = await newPerson(moderator);
  await reviewer.goto("/app/moderation");
  const report = reviewer.getByRole("article", { name: "Poor lighting" }).filter({ hasText: words });
  await expect(report).toBeVisible();
  await checkPage(reviewer);

  // Nobody else sees it before the decision.
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Send a report" })).toBeVisible();
  await checkPage(guest);
  await expect(inPublicList).toHaveCount(before);

  await report.getByRole("button", { name: "Approve as unverified" }).click();
  await expect(reviewer.getByRole("region", { name: "Your last decision" }).getByText(words)).toBeVisible();
  await checkPage(reviewer);

  await guest.reload();
  await expect(inPublicList).toHaveCount(before + 1);
  await expect(inPublicList.getByText("Unverified")).toHaveCount(before + 1);
  await expect(guest.getByText(words)).toHaveCount(0); // only moderators read the text
  await inPublicList.first().getByRole("button", { name: "Show the square on a map" }).click();
  await expect(guest.getByRole("region", { name: "Map of the square of this report" })).toBeVisible();
  await checkPage(guest);
});
