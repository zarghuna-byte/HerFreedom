import { moderator } from "./accounts";
import { checkPage, choosePlace, expect, test } from "./test";

/** The two sizes share a server, so each sends another report. The public list then shows which one is which. */
const REPORTS = {
  phone: { place: "University Town", band: "Evening" },
  desktop: { place: "Saddar Bazar", band: "Night" },
};

test("a report from a guest is public after a moderator has approved it", async ({ newPerson }, { project }) => {
  const { place, band } = REPORTS[project.name as keyof typeof REPORTS];
  const words = `The lamps are broken, seen on a ${project.name}`;
  const day = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const month = new Date(day).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  const guest = await newPerson();
  await guest.goto("/app/reports");
  const inPublicList = guest
    .getByRole("region", { name: "Approved reports" })
    .getByRole("article", { name: "Poor lighting" })
    .filter({ hasText: `${month}, ${band.toLowerCase()}` });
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
  await expect(inPublicList).toHaveCount(0);

  await report.getByRole("button", { name: "Approve as unverified" }).click();
  await expect(reviewer.getByRole("region", { name: "Your last decision" }).getByText(words)).toBeVisible();
  await checkPage(reviewer);

  await guest.reload();
  await expect(inPublicList).toHaveCount(1);
  await expect(inPublicList.getByText("Unverified")).toBeVisible();
  await expect(guest.getByText(words)).toHaveCount(0); // only moderators read the text
  await inPublicList.getByRole("button", { name: "Show the square on a map" }).click();
  await expect(guest.getByRole("region", { name: "Map of the square of this report" })).toBeVisible();
  await checkPage(guest);
});
