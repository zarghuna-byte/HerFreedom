/** On a phone on its side, and on a narrow phone with large text, the buttons at the bottom cover no control. */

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
      const { seen } = await page.getByRole("button", { name: "I'm OK" }).evaluate(lookAt);
      expect(seen).toBe(1);
    });
  });
}

test.describe("320 x 640 with text of 200%", () => {
  test.use({ viewport: { width: 320, height: 640 }, ...PHONE });

  for (const { path, as, error } of PAGES) {
    test(`nothing covers a control of ${path} that has the focus`, async ({ newPerson, watch }) => {
      if (error) watch.expectError(error);
      const page = await newPerson(as && moderator);
      await useLargeText(page);
      await page.goto(path);
      expect(await tabThrough(page)).toEqual([]);
    });
  }

  test("nothing covers a control of an open trip that has the focus", async ({ newPerson }) => {
    const page = await newPerson(await newAccount());
    await useLargeText(page);
    await openTrip(page);
    expect(await tabThrough(page)).toEqual([]);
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
 * Goes through the page once, because a map far down loads only when she comes near it. The Tab key would be past it
 * before its buttons and links are there.
 */
async function loadMaps(page: Page) {
  await ready(page);
  await page.evaluate(async () => {
    const nextFrame = () => new Promise(requestAnimationFrame);
    for (let top = 0; top < document.documentElement.scrollHeight; top += innerHeight) {
      scrollTo(0, top);
      await nextFrame();
      await nextFrame();
    }
    scrollTo(0, 0);
  });
  await expect(page.getByText("The map loads when this part of the page is on the screen.")).toHaveCount(0);
  await ready(page);
}

/**
 * Gives the focus to each control of the page with the Tab key, and returns those that she does not see then, or that
 * are partly covered. What is higher than the free part of the screen, such as a map, may be covered, but not
 * completely. The text of a tooltip may lie over its own button, when Escape closes it and she is still at the button
 * then (WCAG 2.4.11).
 */
async function tabThrough(page: Page) {
  await loadMaps(page);
  const buttonsAtTheBottom = page.getByRole("button", { name: "Emergency", exact: true }).locator("..");
  const free = (await buttonsAtTheBottom.boundingBox())!.y;
  const stops = [];
  for (;;) {
    await page.keyboard.press("Tab");
    // `:focus` finds nothing while the button for the calendar in a field for a date has the focus.
    const focused = await page.evaluateHandle(() => document.activeElement ?? document.body);
    if (await focused.evaluate((one) => one === document.body)) break; // after the last one
    let stop = await focused.evaluate(lookAt);
    if (stop.isOnlyUnderItsTooltip) {
      await page.keyboard.press("Escape");
      stop = await focused.evaluate(lookAt);
    }
    stops.push(stop);
  }
  // The list of what is covered may not be empty only because she did not get far. After the end comes the start again.
  expect(stops.length, "Stops of the Tab key").toBeGreaterThan(5);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  return stops.filter(
    ({ height, covered, seen, hasFocus }) => !hasFocus || seen === 0 || (height <= free && covered > 0),
  );
}

/** How much of `one` is under something with a fixed place on the screen, and how much is to be seen: from 0 to 1. */
function lookAt(one: Element) {
  const { left, top, width, height } = one.getBoundingClientRect();
  const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
  const points = steps.flatMap((x) => steps.map((y) => [left + x * width, top + y * height] as const));
  const findCover = ([x, y]: readonly [number, number]) => {
    let above = document.elementFromPoint(x, y);
    while (above && !above.contains(one) && !one.contains(above)) {
      if (getComputedStyle(above).position === "fixed") return above;
      above = above.parentElement;
    }
    return null;
  };
  const isOnScreen = ([x, y]: readonly [number, number]) => document.elementFromPoint(x, y) !== null;
  const covers = points.map(findCover).filter((cover) => cover !== null);
  const descriptions = one.getAttribute("aria-describedby")?.split(" ") ?? [];
  return {
    control: one.outerHTML.slice(0, 150) + one.textContent.slice(0, 40),
    height,
    covered: covers.length / points.length,
    seen: points.filter((point) => isOnScreen(point) && !findCover(point)).length / points.length,
    hasFocus: one === document.activeElement,
    isOnlyUnderItsTooltip:
      covers.length > 0 && covers.every(({ id, role }) => role === "tooltip" && descriptions.includes(id)),
  };
}
