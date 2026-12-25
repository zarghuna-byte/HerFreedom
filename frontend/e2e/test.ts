/** `test` for this app. Each test fails when a page asks another host for something or reports an error. */

import { AxeBuilder } from "@axe-core/playwright";
import { type BrowserContext, expect, type Locator, type Page, test as base } from "@playwright/test";

import type { Session } from "./accounts";
import { ORIGIN, TILE_HOST } from "./server";

export { expect };

type Watch = { outside: string[]; errors: string[] };

type Fixtures = {
  watch: Watch;
  /** Opens a browser of its own, as another person has one. Without a session she is a guest. */
  newPerson: (session?: Session) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  watch: async ({}, use) => {
    const watch: Watch = { outside: [], errors: [] };
    await use(watch);
    expect.soft(watch.outside, "Nothing may leave this machine").toEqual([]);
    expect.soft(watch.errors, "The browser may not report an error").toEqual([]);
  },
  context: async ({ context, watch }, use) => {
    await guard(context, watch);
    await use(context);
  },
  newPerson: async ({ browser, watch }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (session) => {
      const context = await browser.newContext({ storageState: session });
      contexts.push(context);
      await guard(context, watch);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
});

/** A tile and nothing more, so no search text and no name can go with it. */
const isTile = (url: string) => url.startsWith(TILE_HOST) && /^\/\d+\/\d+\/\d+\.png$/.test(url.slice(TILE_HOST.length));

/** One grey point. The map stretches it. */
const TILE_PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mN48eQ+AAVjAqye5oeDAAAAAElFTkSuQmCC",
  "base64",
);

/** The browser reports each answer with an error code as an error, also where the app asks for it on purpose. */
const EXPECTED_ERRORS = [
  /status of 401 .*\/api\/auth\/me\)$/, // each page asks who is signed in, and this is the answer for a guest
  /status of 404 .*\/api\/shared-trips\/[^/]+\)$/, // a link that has ended
];

async function guard(context: BrowserContext, { outside, errors }: Watch) {
  context.on("console", (message) => {
    const text = `${message.text()} (${message.location().url})`;
    if (message.type() === "error" && !EXPECTED_ERRORS.some((expected) => expected.test(text))) errors.push(text);
  });
  context.on("weberror", (error) => errors.push(String(error.error())));
  await context.route(
    (url) => url.origin !== ORIGIN,
    async (route) => {
      const request = route.request();
      const { referer = `${ORIGIN}/` } = request.headers();
      if (!isTile(request.url())) {
        outside.push(`${request.method()} ${request.url()}`);
        return route.abort();
      }
      // The address of a shared trip opens it, so the server of the tiles may not see it.
      if (referer !== `${ORIGIN}/`) outside.push(`${request.url()} with the address of the page, ${referer}`);
      return route.fulfill({ contentType: "image/png", body: TILE_PICTURE });
    },
  );
}

/** Waits until nothing on the page is loading or moving any more. */
export async function ready(page: Page) {
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.getByText(/^Loading\b/)).toHaveCount(0);
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  // Not with their promise `finished`: on a page that draws nothing new, Chromium can leave it open for minutes.
  const movements = () =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(({ playState, effect }) => playState === "running" && effect?.getTiming().iterations !== Infinity).length,
    );
  await expect.poll(movements, "Movements that have not ended").toBe(0);
}

/** What must be true for every page, at any moment. Use it also when a dialog is open or results are on the screen. */
export async function checkPage(page: Page) {
  await ready(page);
  await expect(page.getByText("Coming in this build")).toHaveCount(0);
  await checkNothingSticksOut(page);
  await checkAccessibility(page);
}

const NARROWEST = 360;

async function checkNothingSticksOut(page: Page) {
  const size = page.viewportSize()!;
  const width = size.width < 640 ? NARROWEST : size.width;
  await page.setViewportSize({ ...size, width });
  const tooWide = await page.evaluate((width) => {
    const { scrollWidth } = document.documentElement;
    if (scrollWidth <= width) return null;
    const out = [...document.body.querySelectorAll("*")].filter((one) => one.getBoundingClientRect().right > width);
    return { scrollWidth, sticksOut: out.slice(-5).map((one) => one.outerHTML.slice(0, 150)) };
  }, width);
  expect(tooWide, `The page scrolls sideways on a screen of ${width} px`).toBeNull();
  await page.setViewportSize(size);
}

async function checkAccessibility(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, impact, help, nodes }) => ({
      rule: `${id} (${impact}): ${help}`,
      where: nodes.map(({ target, failureSummary }) => `${target.join(" ")}: ${failureSummary}`),
    }));
  expect(bad, "axe finds no serious or critical problem").toEqual([]);
}

/** Types into a place search and takes the first place found. */
export async function choosePlace(page: Page, label: string, name: string) {
  await page.getByRole("combobox", { name: label, exact: true }).fill(name);
  await page.getByRole("option", { name }).first().click();
}

/** Presses Tab until `target` has the focus, as somebody does who has only a keyboard. */
export async function tabTo(target: Locator) {
  const { keyboard } = target.page();
  for (let presses = 0; presses < 100; presses++) {
    await keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) {
      return expect(target).toBeInViewport();
    }
  }
  throw new Error(`The Tab key does not come to ${target}`);
}
