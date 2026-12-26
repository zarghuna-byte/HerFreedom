/** `test` for this app. Each test fails when a page asks another host for something or reports an error. */

import { AxeBuilder } from "@axe-core/playwright";
import { type BrowserContext, expect, type Locator, type Page, test as base } from "@playwright/test";

import type { Session } from "./accounts";
import { ORIGIN, TILE_HOST } from "./server";

export { expect };

type Watch = {
  outside: string[];
  errors: string[];
  /** Allows an error that this test causes on purpose, for example with a wrong password. The error then has to come. */
  expectError: (error: RegExp) => void;
};

type Fixtures = {
  watch: Watch;
  /** Opens a browser of its own, as another person has one. Without a session she is a guest. */
  newPerson: (session?: Session) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  watch: async ({}, use, info) => {
    const outside: string[] = [];
    const errors: string[] = [];
    const expected: RegExp[] = [];
    await use({ outside, errors, expectError: (error) => expected.push(error) });
    const others = errors.filter((text) => !expected.some((error) => error.test(text)));
    const missing = expected.filter((error) => !errors.some((text) => error.test(text)));
    const early = info.errors.length > 0; // it stopped, perhaps before the error that it expects
    expect.soft(outside, "Nothing may leave this machine").toEqual([]);
    expect.soft(others, "The browser may not report an error").toEqual([]);
    if (!early) expect.soft(missing, "The browser did not report an error that the test expects").toEqual([]);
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

/**
 * The browser reports each answer with an error code as an error. This one comes on every page, which asks who is signed
 * in, and it is the answer for a guest. For an error in one test there is `watch.expectError`.
 */
const NOT_SIGNED_IN = /status of 401 .*\/api\/auth\/me\)$/;

async function guard(context: BrowserContext, { outside, errors }: Watch) {
  context.on("console", (message) => {
    const text = `${message.text()} (${message.location().url})`;
    if (message.type() === "error" && !NOT_SIGNED_IN.test(text)) errors.push(text);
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
  await expect(page.getByText(/^(Still )?loading\b/i)).toHaveCount(0);
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  await expect(page.locator(".animate-pulse")).toHaveCount(0); // what stands in the place of a chart
  // Not with their promise `finished`: on a page that draws nothing new, Chromium can leave it open for minutes.
  // Not for the parts of a drawing: Rumi stands on every page and moves for five seconds, and no check looks at that.
  const movements = () =>
    page.evaluate(
      () =>
        document.getAnimations().filter(({ playState, effect }) => {
          const { target } = effect as KeyframeEffect;
          return playState === "running" && effect!.getTiming().iterations !== Infinity && !target?.closest("svg");
        }).length,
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

/**
 * The page, each dialog, each box that scrolls by itself, and each bar with a fixed place: nobody can scroll to what is
 * beside the screen there. Only tables may scroll sideways, in their `TableScroll`.
 */
export async function checkNothingSticksOut(page: Page) {
  const size = page.viewportSize()!;
  const width = size.width < 640 ? Math.min(size.width, NARROWEST) : size.width;
  await page.setViewportSize({ ...size, width });
  const tooWide = () =>
    page.evaluate(() => {
      const start = (one: Element) => one.outerHTML.slice(0, 150);
      const screen = document.documentElement.clientWidth;
      return [...document.querySelectorAll("*:not(.table-scroll)")]
        .filter((box) => {
          const { position, overflowX } = getComputedStyle(box);
          const isFixed = position === "fixed" && box.clientWidth > 1; // a link for the keyboard is one point until then
          if (isFixed && box.getBoundingClientRect().right > screen) return true;
          if (box.scrollWidth <= box.clientWidth) return false;
          return isFixed || box.matches(":root, [role=dialog]") || /auto|scroll/.test(overflowX);
        })
        .map((box) => {
          const { right } = box.getBoundingClientRect();
          const edge = Math.min(right, screen);
          const out = [...box.querySelectorAll("*")].filter((one) => one.getBoundingClientRect().right > edge);
          const { scrollWidth, clientWidth } = box;
          return { box: start(box), scrollWidth, clientWidth, sticksOut: out.slice(-5).map(start) };
        });
    });
  const message = `Nothing scrolls sideways on a screen of ${width} px`;
  await expect.poll(tooWide, { message, timeout: 5_000 }).toEqual([]);
  await page.setViewportSize(size);
}

async function checkAccessibility(page: Page) {
  const { violations } = await new AxeBuilder({ page }).options({ rules: { "target-size": { enabled: true } } }).analyze();
  const bad = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(bad.map(inWords), "axe finds no serious or critical problem").toEqual([]);
  await checkContrast(page);
}

type Finding = Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"][number];

const inWords = ({ id, impact, help, nodes }: Finding) => ({
  rule: `${id} (${impact}): ${help}`,
  where: nodes.map(({ target, html, failureSummary }) => `${target.join(" ")}: ${html.slice(0, 150)} ${failureSummary}`),
});

/**
 * Where something lies over a text or behind it, axe cannot tell the contrast, and says so without a failure. This takes
 * such things away for a moment. So nobody measures a text against the streets of the landing page. There, plum on rose
 * has 4.7:1, and white on berry at 45% over plum 6.2:1.
 */
const FLAT = `
  /* fixed bars, and boxes that hide a part of what is in them */
  [data-flat] { position: static !important; height: auto !important; max-height: none !important }
  /* the shadow at the edge of a wide table, and the columns that are out of sight */
  .table-scroll { background: none !important }
  .table-scroll > * { zoom: 0.4 }
  /* A cell of two rows, for which axe takes the second row for something that lies over it. All tables are on white
     cards today. These cells are measured on white also when a table gets another colour behind it. */
  [rowspan] { position: relative; z-index: 1; background: white; white-space: nowrap }
  /* the streets behind the landing page, and the map, of which axe also sees what is cut off */
  [aria-hidden=true]:has(> svg[viewBox="0 0 1200 722"]) { visibility: hidden !important }
  .leaflet-tile-pane, .leaflet-map-pane svg { display: none !important }
`;

/** What stays undecided all the same, each with its reason. */
const UNDECIDED = [
  // Letters in a chart or a drawing. Their colour is a `fill`, and axe reads only `color`. See `checkLetters`.
  /^<(text|tspan)\b/,
];

async function checkContrast(page: Page) {
  await checkLetters(page);
  await page.evaluate(() => {
    // Also an open dialog and what is around it. Otherwise axe leaves out, without a word, what is out of sight there.
    for (const one of document.querySelectorAll<HTMLElement>("body *")) {
      const { position, overflowY, maxHeight } = getComputedStyle(one);
      if (/fixed|sticky/.test(position) || /auto|scroll/.test(overflowY) || maxHeight !== "none") one.dataset.flat = "";
    }
  });
  const flat = await page.addStyleTag({ content: FLAT });
  const axe = new AxeBuilder({ page }).withRules("color-contrast");
  if (await page.locator("[aria-modal=true]").count()) axe.include("[aria-modal=true]"); // the page behind it is dimmed
  const { violations, incomplete } = await axe.analyze();
  await flat.evaluate((style) => {
    (style as Element).remove();
    for (const one of document.querySelectorAll<HTMLElement>("[data-flat]")) delete one.dataset.flat;
  });

  const unclear = incomplete
    .map((rule) => ({ ...rule, nodes: rule.nodes.filter(({ html }) => !UNDECIDED.some((known) => known.test(html))) }))
    .filter(({ nodes }) => nodes.length);
  expect(violations.map(inWords), "Each text has enough contrast").toEqual([]);
  expect(unclear.map(inWords), "axe can tell the contrast of each text").toEqual([]);
}

/** Plum in charts, which are on white cards, and in drawings also white, which is there on plum. */
async function checkLetters(page: Page) {
  const others = await page.locator("svg :is(text, tspan)").evaluateAll((letters) =>
    letters
      .map((one) => ({ text: one.textContent, isInChart: !!one.closest("[role=img]"), fill: getComputedStyle(one).fill }))
      .filter(({ isInChart, fill }) => fill !== "rgb(101, 58, 81)" && (isInChart || fill !== "rgb(255, 255, 255)")),
  );
  expect(others, "The letters in charts and drawings have a colour that is known to be readable").toEqual([]);
}

/** Types into a place search and takes the first place found. */
export async function choosePlace(page: Page, label: string, name: string) {
  await page.getByRole("combobox", { name: label, exact: true }).fill(name);
  await page.getByRole("option", { name }).first().click();
}

/** The names in the bar at the bottom of a phone. The other pages are under "More". */
const IN_BAR: Record<string, string> = {
  SafeRoute: "SafeRoute",
  "Safety Map": "Map",
  "Nearby Help": "Help",
  "Safety Check-in": "Check-in",
};

/** Goes to another page of the app with its links, so that the Back button comes back without a new load. */
export async function openPage(page: Page, name: string) {
  const label = page.viewportSize()!.width < 1024 ? IN_BAR[name] : name;
  if (!label) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("navigation").getByRole("link", { name: label ?? name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

/**
 * Text of 200%, as somebody sets it in the browser. Use it before the page opens. The media queries in rem follow only
 * this setting, and not a size that a script gives to the page.
 */
export async function useLargeText(page: Page) {
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
}

/** For the arrival of a trip. The page reads a time of day in Peshawar, which is five hours ahead of UTC. */
export const inTwoHours = () => new Date(Date.now() + (5 + 2) * 60 * 60 * 1000).toISOString().slice(11, 16);

/** Sends a message to Rumi. The chat must be open. */
export async function ask(page: Page, message: string) {
  await page.getByLabel("Your question").fill(message);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

/** Presses Tab until `target` has the focus, as somebody does who has only a keyboard. She must see where she is. */
export async function tabTo(target: Locator) {
  const { keyboard } = target.page();
  for (let presses = 0; presses < 100; presses++) {
    await keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) return checkFocusIsSeen(target);
  }
  throw new Error(`The Tab key does not come to ${target}`);
}

async function checkFocusIsSeen(target: Locator) {
  await expect(target).toBeInViewport();
  const covered = () =>
    target.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return top && (element.contains(top) || top.contains(element)) ? null : (top?.outerHTML.slice(0, 150) ?? "nothing");
    });
  const message = `Nothing lies over ${target}, which has the focus`;
  await expect.poll(covered, { message, timeout: 5_000 }).toBeNull();

  // Two pictures of each side, the second without the ring. Where the ring is cut off or covered, they are the same.
  const { x, y, width, height } = (await target.boundingBox())!;
  const sides = {
    above: { x: x + width / 4, y: y - 6, width: width / 2, height: 6 },
    below: { x: x + width / 4, y: y + height, width: width / 2, height: 6 },
    "left of": { x: x - 6, y: y + height / 4, width: 6, height: height / 2 },
    "right of": { x: x + width, y: y + height / 4, width: 6, height: height / 2 },
  };
  for (const [side, clip] of Object.entries(sides)) {
    const picture = (style?: string) => target.page().screenshot({ clip, animations: "disabled", style });
    const same = (await picture()).equals(await picture("* { outline-color: transparent !important }"));
    expect.soft(same, `No focus ring is to be seen ${side} ${target}`).toBe(false);
  }
}
