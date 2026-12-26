import { newAccount } from "./accounts";
import { checkPage, choosePlace, expect, inTwoHours, test } from "./test";

test("a shared trip opens for somebody without an account, until the trip ends", async ({ newPerson, watch }) => {
  watch.expectError(/status of 404 .*\/api\/shared-trips\/[^/]+\)$/); // at the end, when the link is dead
  const traveller = await newPerson(await newAccount("Amina"));
  await traveller.goto("/app/check-in");
  await choosePlace(traveller, "Where are you going?", "Saddar Bazar");
  const arrival = inTwoHours();
  await traveller.getByLabel("When do you expect to arrive?").fill(arrival);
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
  await expect(friend.getByText(arrival)).toBeVisible();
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

for (const failure of ["no answer", "no connection"]) {
  test(`while Stop sharing gets ${failure}, the page says so, and no position goes on the link`, async ({
    newPerson,
    watch,
  }) => {
    if (failure === "no connection") watch.expectError(/ERR_FAILED .*\/api\/trips\/stop-sharing\)$/);
    watch.expectError(/status of 404 .*\/api\/shared-trips\/[^/]+\)$/); // at the end, when the link is dead
    const traveller = await newPerson(await newAccount("Amina"));
    await traveller.context().grantPermissions(["geolocation"]);
    await traveller.context().setGeolocation({ latitude: 34.0151, longitude: 71.5249 });
    const checkIns: unknown[] = [];
    traveller.on("request", (request) => {
      if (request.url().endsWith("/api/trips/checkin")) checkIns.push(request.postDataJSON());
    });

    await traveller.goto("/app/check-in");
    await choosePlace(traveller, "Where are you going?", "Saddar Bazar");
    await traveller.getByLabel("When do you expect to arrive?").fill(inTwoHours());
    await traveller.getByRole("checkbox", { name: "Share this trip with a link" }).check();
    await traveller.getByRole("checkbox", { name: "Share my location when I check in" }).check();
    await traveller.getByRole("button", { name: "Start trip" }).click();
    const link = await traveller.getByLabel("Link to this trip").inputValue();
    await traveller.getByRole("button", { name: "I'm OK" }).click();
    await expect(traveller.getByText("Your check-in is saved, and your position is on the link.")).toBeVisible();
    expect(checkIns).toEqual([{}, { location: { lat: 34.0151, lon: 71.5249 } }]);

    const checkInWithoutPosition = async () => {
      checkIns.length = 0;
      await traveller.getByRole("button", { name: "I'm OK" }).click();
      await expect(traveller.getByText("Your check-in is saved. Nobody else sees this check-in.")).toBeVisible();
      expect(checkIns).toEqual([{}]);
    };
    const stop = "**/api/trips/stop-sharing";
    await traveller.route(stop, (route) => (failure === "no answer" ? undefined : route.abort()));
    await traveller.evaluate(() => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (time) => timeout(time / 15); // the page waits for 15 seconds, and this test for one
    });
    await traveller.getByRole("button", { name: "Stop sharing" }).click();
    await expect(traveller.getByText(/so the link may still work\./)).toBeVisible();
    await checkInWithoutPosition();

    await traveller.reload();
    await expect(traveller.getByText("but the link may still work. Press it again.")).toBeVisible();
    await expect(traveller.getByText("so your position does not go on the link any more.")).toBeVisible();
    await checkPage(traveller);
    await checkInWithoutPosition();
    await traveller.unroute(stop);

    const friend = await newPerson();
    await friend.goto(link);
    await expect(friend.getByRole("heading", { name: "Saddar Bazar" })).toBeVisible(); // so the page was right to warn her
    await traveller.getByRole("button", { name: "Stop sharing" }).click();
    await expect(traveller.getByText("The link no longer works.")).toBeVisible();
    await expect(traveller.getByText(/may still work/)).toHaveCount(0);
    await friend.reload();
    await expect(friend.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  });
}
