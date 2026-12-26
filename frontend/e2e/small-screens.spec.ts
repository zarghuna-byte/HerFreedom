/**
 * A phone on its side, and a narrow phone with large text. `test.fail` marks what waits for its repair. Once it is
 * repaired, the test fails until somebody takes this mark away.
 */

import type { Page } from "@playwright/test";

import { newAccount } from "./accounts";
import { checkNothingSticksOut, choosePlace, expect, inTwoHours, ready, test, useLargeText } from "./test";

const PHONE = { isMobile: true, hasTouch: true };

for (const [width, height] of [
  [740, 360],
  [640, 320],
] as const) {
  test.describe(`${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, ...PHONE });

    test("nothing covers a control of an open trip that has the focus", async ({ newPerson }) => {
      const page = await newPerson(await newAccount());
      await openTrip(page);
      expect(await tabThrough(page)).toEqual([]);
    });

    test("nothing covers the button for a check-in when the page of an open trip has loaded", async ({ newPerson }) => {
      const page = await newPerson(await newAccount());
      await openTrip(page);
      const part = await page.getByRole("button", { name: "I'm OK" }).evaluate(coveredPart);
      test.fail(true, "The bar at the bottom of the screen covers it until she scrolls");
      expect(part).toBe(0);
    });
  });
}

test.describe("320 x 640 with text of 200%", () => {
  test.use({ viewport: { width: 320, height: 640 }, ...PHONE });
  const TOO_SMALL = "`scroll-padding-bottom` is less than the height of the buttons at the bottom with this text";

  test("nothing covers a control of an open trip that has the focus", async ({ newPerson }) => {
    const page = await newPerson(await newAccount());
    await useLargeText(page);
    await openTrip(page);
    const covered = await tabThrough(page);
    test.fail(true, TOO_SMALL);
    expect(covered).toEqual([]);
  });

  test("nothing covers a control of Community Reports that has the focus", async ({ page }) => {
    await useLargeText(page);
    await page.goto("/app/reports");
    const covered = await tabThrough(page);
    test.fail(true, TOO_SMALL);
    expect(covered).toEqual([]);
  });

  test("Nearby Help does not scroll sideways, also with a list of places", async ({ page }) => {
    await useLargeText(page);
    await page.goto("/app/help");
    await ready(page);
    await checkNothingSticksOut(page);
    await choosePlace(page, "Or search for a place in Peshawar", "University Town");
    await expect(page.getByRole("article").first()).toBeVisible();
    await checkNothingSticksOut(page);
  });
});

/** Starts a trip and loads its page again, so that the page is at its top. */
async function openTrip(page: Page) {
  await page.goto("/app/check-in");
  await choosePlace(page, "Where are you going?", "Saddar Bazar");
  await page.getByLabel("When do you expect to arrive?").fill(inTwoHours());
  await page.getByRole("button", { name: "Start trip" }).click();
  await expect(page.getByRole("heading", { name: "Your trip to Saddar Bazar" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "I'm OK" })).toBeVisible();
  await ready(page);
}

/** Gives the focus to each control of the page with the Tab key, and returns those that are partly covered then. */
async function tabThrough(page: Page) {
  await ready(page);
  const covered: { control: string; part: number }[] = [];
  const focused = page.locator(":focus");
  for (;;) {
    await page.keyboard.press("Tab");
    if ((await focused.count()) === 0) return covered; // after the last one
    const part = await focused.evaluate(coveredPart);
    if (part > 0) covered.push({ control: await focused.evaluate((one) => one.outerHTML.slice(0, 150)), part });
  }
}

/** How much of `one` is under something that has a fixed place on the screen: 0 for nothing, 1 for all. */
function coveredPart(one: Element) {
  const { left, top, width, height } = one.getBoundingClientRect();
  const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
  const points = steps.flatMap((x) => steps.map((y) => [left + x * width, top + y * height] as const));
  const isCovered = ([x, y]: readonly [number, number]) => {
    let above = document.elementFromPoint(x, y);
    while (above && !above.contains(one) && !one.contains(above)) {
      if (getComputedStyle(above).position === "fixed") return true;
      above = above.parentElement;
    }
    return false;
  };
  return points.filter(isCovered).length / points.length;
}
