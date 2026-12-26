import { newAccount } from "./accounts";
import { checkPage, choosePlace, expect, test } from "./test";

test("a shared trip opens for somebody without an account, until the trip ends", async ({ newPerson, watch }) => {
  watch.expectError(/status of 404 .*\/api\/shared-trips\/[^/]+\)$/); // at the end, when the link is dead
  const traveller = await newPerson(await newAccount("Amina"));
  await traveller.goto("/app/check-in");
  await choosePlace(traveller, "Where are you going?", "Saddar Bazar");
  // The page reads a time of day in Peshawar, which is five hours ahead of UTC.
  const inTwoHours = new Date(Date.now() + (5 + 2) * 60 * 60 * 1000).toISOString().slice(11, 16);
  await traveller.getByLabel("When do you expect to arrive?").fill(inTwoHours);
  await traveller.getByRole("checkbox", { name: "Share this trip with a link" }).check();
  await checkPage(traveller);
  await traveller.getByRole("button", { name: "Start trip" }).click();
  await expect(traveller.getByRole("heading", { name: "Your trip to Saddar Bazar" })).toBeVisible();
  await traveller.getByRole("button", { name: "I'm OK" }).click();
  await expect(traveller.getByText("Your check-in is saved.")).toBeVisible();
  await checkPage(traveller);
  const link = await traveller.getByLabel("Link to this trip").inputValue();

  const friend = await newPerson();
  await friend.goto(link);
  await expect(friend.getByRole("heading", { name: "Saddar Bazar" })).toBeVisible();
  await expect(friend.getByText(inTwoHours)).toBeVisible();
  await expect(friend.getByText("Amina")).toHaveCount(0); // the page never says whose trip it is
  await expect(friend.getByRole("region", { name: /map/i })).toBeVisible();
  await checkPage(friend);

  await traveller.getByRole("button", { name: "I've arrived" }).click();
  await expect(traveller.getByText("Its link no longer works.")).toBeVisible();
  await checkPage(traveller);

  await friend.reload();
  await expect(friend.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await expect(friend.getByText("Saddar Bazar")).toHaveCount(0);
  await checkPage(friend);
});
