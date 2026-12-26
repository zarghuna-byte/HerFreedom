/**
 * A phone on its side, and a narrow phone with large text. `test.fail` marks what waits for its repair. Once it is
 * repaired, the test fails until somebody takes this mark away.
 */

import type { Page } from "@playwright/test";

import { moderator, newAccount } from "./accounts";
import { PAGES } from "./pages";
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
      const { covered } = await page.getByRole("button", { name: "I'm OK" }).evaluate(lookAt);
      test.fail(true, "The bar at the bottom of the screen covers it until she scrolls");
      expect(covered).toBe(0);
    });
  });
}

test.describe("320 x 640 with text of 200%", () => {
  test.use({ viewport: { width: 320, height: 640 }, ...PHONE });
  const TOO_SMALL = "`scroll-padding-bottom` is less than the height of the buttons at the bottom with this text";
  const WAITING: Record<string, string> = {
    "/app": TOO_SMALL,
    "/app/route": TOO_SMALL,
    "/app/map": TOO_SMALL,
    "/app/risk": TOO_SMALL,
    "/app/check-in": TOO_SMALL,
    "/app/reports": `${TOO_SMALL}. Also, in a text box the browser only brings the line of the cursor into view`,
    "/app/settings": TOO_SMALL,
    "/app/no-such-page": TOO_SMALL,
  };

  for (const { path, as, error } of PAGES) {
    test(`nothing covers a control of ${path} that has the focus`, async ({ newPerson, watch }) => {
      if (error) watch.expectError(error);
      const page = await newPerson(as && moderator);
      await useLargeText(page);
      await page.goto(path);
      const covered = await tabThrough(page);
      test.fail(path in WAITING, WAITING[path]);
      expect(covered).toEqual([]);
    });
  }

  test("nothing covers a control of an open trip that has the focus", async ({ newPerson }) => {
    const page = await newPerson(await newAccount());
    await useLargeText(page);
    await openTrip(page);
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

/**
 * Gives the focus to each control of the page with the Tab key, and returns those that are partly covered then. What is
 * higher than the free part of the screen, such as a map, may be covered, but not completely.
 */
async function tabThrough(page: Page) {
  await ready(page);
  const free = (await page.getByRole("button", { name: "Emergency", exact: true }).boundingBox())!.y;
  const stops = [];
  for (;;) {
    await page.keyboard.press("Tab");
    // `:focus` finds nothing while the button for the calendar in a field for a date has the focus.
    const focused = await page.evaluateHandle(() => document.activeElement ?? document.body);
    if (await focused.evaluate((one) => one === document.body)) break; // after the last one
    stops.push(await focused.evaluate(lookAt));
  }
  // The list of what is covered may not be empty only because she did not get far. After the end comes the start again.
  expect(stops.length, "Stops of the Tab key").toBeGreaterThan(5);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  return stops.filter(({ height, covered, seen }) => (height > free ? seen === 0 : covered > 0));
}

/** How much of `one` is under something with a fixed place on the screen, and how much is to be seen: from 0 to 1. */
function lookAt(one: Element) {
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
  const isOnScreen = ([x, y]: readonly [number, number]) => document.elementFromPoint(x, y) !== null;
  return {
    control: one.outerHTML.slice(0, 150) + one.textContent.slice(0, 40),
    height,
    covered: points.filter(isCovered).length / points.length,
    seen: points.filter((point) => isOnScreen(point) && !isCovered(point)).length / points.length,
  };
}
