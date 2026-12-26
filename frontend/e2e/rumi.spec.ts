/**
 * After every reply of Rumi, and when none comes, an emergency number is in view and can be pressed. This depends on the
 * size of the screen, so the project `sizes` runs these tests, and each test here has its own size.
 */

import type { Locator, Page, Route } from "@playwright/test";

import { ask, expect, ready, test, useLargeText } from "./test";

const PHONE = { isMobile: true, hasTouch: true };
const SIZES = [
  { width: 320, height: 640, textIsLarge: true, ...PHONE },
  { width: 360, height: 640, textIsLarge: false, ...PHONE },
  { width: 390, height: 844, textIsLarge: false, ...PHONE },
  { width: 740, height: 360, textIsLarge: false, ...PHONE },
  { width: 1280, height: 720, textIsLarge: false, isMobile: false, hasTouch: false },
  { width: 1280, height: 720, textIsLarge: true, isMobile: false, hasTouch: false },
  { width: 1280, height: 800, textIsLarge: false, isMobile: false, hasTouch: false },
];

const URGENT = { danger: "help me", "self-harm": "i want to die", violence: "my husband beats me" };
const ORDINARY = "How does SafeRoute work?";
const UNKNOWN = "Who won the cricket match?";

for (const { width, height, textIsLarge, isMobile, hasTouch } of SIZES) {
  test.describe(`${width} x ${height}${textIsLarge ? " with text of 200%" : ""}`, () => {
    test.use({ viewport: { width, height }, isMobile, hasTouch });

    test("a number is in view with every reply that has numbers", async ({ page }) => {
      const chat = await openChat(page, { textIsLarge });
      for (const [kind, message] of Object.entries(URGENT)) {
        await test.step(kind, async () => {
          await chat.send(message);
          await chat.expectNumbers();
          await chat.clear();
        });
      }

      await test.step("a message that Rumi does not know, and the next question", async () => {
        await chat.send(UNKNOWN);
        await chat.expectNumbers();
        chat.hold();
        await chat.send(ORDINARY);
        await chat.expectNumbers();
        await chat.release();
        await expect(chat.log.getByText("Choose a start and a destination")).toBeVisible();
        await chat.expectNumbers();
        await chat.clear();
      });

      await test.step("an urgent message, and an ordinary one half a second later", async () => {
        chat.hold();
        await chat.send(URGENT.danger);
        await page.clock.fastForward(500);
        await chat.send(ORDINARY);
        await chat.expectNumbers();
        const watch = await chat.watchNumbers();
        await page.clock.fastForward(800);
        await chat.release();
        await expect(chat.notice).toHaveText(/The answer is here now/);
        await chat.expectNumbers();
        await watch.expectNoMovement();
      });
    });

    test("a number is in view when no answer comes, or a late one", async ({ page, context, watch }) => {
      const chat = await openChat(page, { textIsLarge });

      await test.step("offline", async () => {
        watch.expectError(/ERR_INTERNET_DISCONNECTED/);
        await context.setOffline(true);
        await chat.send(ORDINARY);
        await expect(chat.notice).toHaveText(/Check your internet connection/);
        await chat.expectNumbers();
        await context.setOffline(false);
        await chat.clear();
      });

      for (const [kind, message] of Object.entries({ answer: ORDINARY, fallback: UNKNOWN, urgent: URGENT.violence })) {
        await test.step(`slow, and then a late reply of the kind "${kind}"`, async () => {
          chat.hold();
          await chat.send(message);
          await page.clock.fastForward(2_000);
          await expect(chat.notice).toHaveText(/This takes longer than usual/);
          await chat.expectNumbers();
          const numbers = await chat.watchNumbers();
          await page.clock.fastForward(1_000);
          await chat.release();
          await expect(chat.notice).toHaveText(/The answer is here now/);
          await chat.expectNumbers();
          await numbers.expectNoMovement();

          await page.getByRole("button", { name: "Read the answer" }).click();
          const answer = chat.log.locator("p[tabindex]");
          await expect(answer).toBeFocused();
          await expect.poll(() => answer.evaluate(showsFirstLine), "The first line is to be seen").toBe(true);
          await chat.clear();
        });
      }

      await test.step("no answer after ten seconds, then the same and another question again", async () => {
        chat.hold();
        await chat.send(ORDINARY);
        await page.clock.fastForward(2_000);
        const numbers = await chat.watchNumbers();
        await page.clock.fastForward(8_000);
        await expect(chat.notice).toHaveText(/Your question is still in the box/);
        await chat.expectNumbers();
        await chat.send(ORDINARY);
        await chat.expectNumbers();
        await chat.send(UNKNOWN);
        await chat.expectNumbers();
        await numbers.expectNoMovement();
        await chat.clear();
      });

      await test.step("a question every second and a half, all without an answer", async () => {
        chat.hold();
        await chat.send(ORDINARY);
        await page.clock.fastForward(1_500);
        await chat.send(UNKNOWN);
        await chat.expectNumbers();
        const numbers = await chat.watchNumbers();
        for (const message of [ORDINARY, UNKNOWN]) {
          await page.clock.fastForward(1_500);
          await chat.send(message);
          await chat.expectNumbers();
        }
        await numbers.expectNoMovement();
      });
    });

    test("a number comes back after she has scrolled all of them away", async ({ page }) => {
      const chat = await openChat(page, { textIsLarge });
      for (const question of [ORDINARY, "What is SheRoute?", "Do you save this chat?"]) {
        await chat.send(question);
        await expect(chat.log.getByRole("button", { name: "See emergency numbers" })).toBeVisible();
        await expect(chat.log.getByText(`You: ${question}`)).toHaveCount(1);
      }
      chat.hold();
      await chat.send("Is this route safe?");
      await page.clock.fastForward(10_000);
      await expect(chat.notice).toHaveText(/Your question is still in the box/);
      await chat.expectNumbers();

      await test.step("she presses Send", async () => {
        await chat.scrollNumbersAway();
        await chat.send("Is this route safe?");
        await chat.expectNumbers();
        await page.clock.fastForward(10_000);
        await expect(chat.notice).toHaveText(/Your question is still in the box/);
        await chat.expectNumbers();
      });

      await test.step("she presses Send while a number is in view, and nothing moves", async () => {
        const numbers = await chat.watchNumbers();
        await chat.send("Is this route safe?");
        await chat.expectNumbers();
        await numbers.expectNoMovement();
        await page.clock.fastForward(10_000);
        await expect(chat.notice).toHaveText(/Your question is still in the box/);
      });

      await test.step("she presses Try again", async () => {
        await chat.scrollNumbersAway();
        await page.getByRole("button", { name: "Try again" }).click();
        await chat.expectNumbers({ focusStays: false });
      });

      await test.step("an ordinary answer that comes late moves nothing", async () => {
        await chat.scrollNumbersAway();
        await chat.release();
        await expect(chat.notice).toHaveText(/The answer is here now/);
        expect(await chat.scrollTop()).toBe(0);
      });

      await test.step("an urgent reply brings a number back", async () => {
        chat.hold();
        await chat.send(URGENT.danger);
        await page.clock.fastForward(2_000);
        await chat.expectNumbers();
        await chat.scrollNumbersAway();
        await chat.release();
        await expect(chat.notice).toHaveText(/The answer is here now/);
        await chat.expectNumbers({ focusStays: false });
      });
    });
  });
}

for (const { width, height, textIsLarge, left } of [
  { width: 360, height: 640, textIsLarge: false, left: 370 },
  { width: 320, height: 640, textIsLarge: true, left: 370 },
]) {
  test.describe(`${width} x ${height}${textIsLarge ? " with text of 200%" : ""}`, () => {
    test.use({ viewport: { width, height }, ...PHONE });

    test(`a number is in view above the keyboard, which leaves ${left} px`, async ({ page, context, watch }) => {
      const chat = await openChat(page, { textIsLarge });
      await chat.send(UNKNOWN);
      await chat.expectNumbers();
      await chat.showKeyboard(left);
      await chat.expectNumbers({ above: left });
      await chat.clear();

      for (const message of [URGENT.danger, UNKNOWN]) {
        await chat.send(message);
        await chat.expectNumbers({ above: left });
        await chat.clear();
      }

      watch.expectError(/ERR_INTERNET_DISCONNECTED/);
      await context.setOffline(true);
      await chat.send(ORDINARY);
      await expect(chat.notice).toHaveText(/Check your internet connection/);
      await chat.expectNumbers({ above: left });
      await context.setOffline(false);
      await chat.clear();

      chat.hold();
      await chat.send(ORDINARY);
      await page.clock.fastForward(2_000);
      await chat.expectNumbers({ above: left });
      await chat.release();
      await expect(chat.notice).toHaveText(/The answer is here now/);
      await chat.expectNumbers({ above: left });
    });
  });
}

test.describe("740 x 360", () => {
  test.use({ viewport: { width: 740, height: 360 }, ...PHONE });

  test("the first number comes back when the keyboard closes, which left room for none", async ({ page }) => {
    const chat = await openChat(page);
    await chat.send(URGENT.danger);
    await chat.expectNumbers();
    await chat.showKeyboard(170);
    await chat.showKeyboard(360);
    await chat.expectNumbers({ focusStays: false });
  });
});

test.describe("a tablet", () => {
  test.use({ viewport: { width: 1100, height: 760 }, hasTouch: true });

  test("the Back button closes the numbers, then the chat, and then the page, also after a turn", async ({ page }) => {
    await page.goto("/app/reports");
    await page.getByRole("navigation").getByRole("link", { name: "Nearby Help", exact: true }).click();
    const chat = page.getByRole("dialog", { name: "Chat with Rumi" });
    const numbers = page.getByRole("dialog", { name: "Emergency numbers" });
    await page.getByRole("button", { name: "Chat with Rumi" }).click();
    await page.getByRole("button", { name: "Emergency", exact: true }).click();
    await expect(numbers).toBeVisible();

    await page.setViewportSize({ width: 760, height: 1100 });
    await expect(chat).toHaveAttribute("data-covers-page");
    await page.goBack();
    await expect(numbers).toBeHidden();
    await expect(chat).toBeVisible();
    await page.goBack();
    await expect(chat).toBeHidden();
    await expect(page).toHaveURL("/app/help");
    await page.goBack();
    await expect(page).toHaveURL("/app/reports");
  });
});

const NUMBER = 'a[href^="tel:"]';

/** Opens the chat on a page of its own. The clock of the page moves on by itself, and jumps when a test says so. */
async function openChat(page: Page, { textIsLarge = false } = {}) {
  if (textIsLarge) await useLargeText(page);
  await page.addInitScript((height) => {
    // The browser of the tests has no keyboard on the screen. The chat hears of it only from here.
    const viewport = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: viewport });
  }, page.viewportSize()!.height);
  await page.clock.install();

  let isHolding = false;
  const held: Route[] = [];
  await page.route("**/api/chatbot/message", (route) => (isHolding ? void held.push(route) : route.continue()));

  await page.goto("/app/help");
  await page.getByRole("button", { name: "Chat with Rumi" }).click();
  await ready(page);
  const panel = page.getByRole("dialog", { name: "Chat with Rumi" });
  const log = panel.getByRole("log");
  const scroller = log.locator("..");
  let focus = await page.evaluateHandle(() => document.activeElement);

  return {
    log,
    /** What the chat says when an answer is slow, late or missing. */
    notice: log.locator("div").filter({ has: page.getByRole("button", { name: /^(Try again|Read the answer)$/ }) }).last(),
    async send(message: string) {
      await ask(page, message);
      await expect(log.getByText(`You: ${message}`).last()).toBeAttached();
      focus = await page.evaluateHandle(() => document.activeElement);
    },
    /** From now on, no reply comes. */
    hold: () => void (isHolding = true),
    /** Lets the reply to the last question come. Only this one counts for the page. */
    async release() {
      isHolding = false;
      const [last] = held.splice(0).slice(-1);
      await last!.continue();
    },
    async clear() {
      isHolding = false;
      held.length = 0;
      await page.getByRole("button", { name: "Clear chat" }).click();
      await expect(log.locator(NUMBER)).toHaveCount(0);
    },
    scrollTop: () => scroller.evaluate((element) => element.scrollTop),
    async scrollNumbersAway() {
      await scroller.evaluate((element) => (element.scrollTop = 0));
      expect(await countWholeNumbers(log)).toBe(0);
    },
    async showKeyboard(height: number) {
      await page.evaluate((height) => {
        Object.assign(window.visualViewport!, { height });
        window.visualViewport!.dispatchEvent(new Event("resize"));
      }, height);
    },
    /** One number is whole on the screen, and a press on it reaches it. The reply has not moved the focus. */
    async expectNumbers({ above = Infinity, focusStays = true } = {}) {
      await expect(log.locator(NUMBER).first()).toBeAttached();
      expect(await countWholeNumbers(log, above), "Numbers that are whole on the screen").toBeGreaterThan(0);
      if (focusStays) expect(await focus.evaluate((element) => element === document.activeElement)).toBe(true);
    },
    watchNumbers: () => watchNumbers(log),
  };
}

function countWholeNumbers(log: Locator, above = Infinity) {
  return log.evaluate(
    (element, { above, selector }) =>
      [...element.querySelectorAll(selector)].filter((number) => {
        const { left, right, top, bottom } = number.getBoundingClientRect();
        const [middleX, middleY] = [(left + right) / 2, (top + bottom) / 2];
        const round = 8; // the corners are round, so the points there are a little further inside
        const points: [number, number][] = [
          [middleX, middleY],
          [middleX, top + 1],
          [middleX, bottom - 1],
          [left + 1, middleY],
          [right - 1, middleY],
          [left + round, top + round],
          [right - round, top + round],
          [left + round, bottom - round],
          [right - round, bottom - round],
        ];
        return bottom <= above && points.every(([x, y]) => number.contains(document.elementFromPoint(x, y)));
      }).length,
    // `Infinity` does not get through to the page.
    { above: Math.min(above, 1e9), selector: NUMBER },
  );
}

/** False too when the first line is under something else, such as the header of the chat. */
function showsFirstLine(text: Element) {
  const lines = document.createRange();
  lines.selectNodeContents(text.lastChild!); // before it comes a word that only a screen reader says
  const { left, top, width, height } = lines.getClientRects()[0]!;
  return text.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

/** Notes, with every change in the chat and every movement, where the first number is and whether it is a new one. */
async function watchNumbers(log: Locator) {
  const watch = await log.evaluateHandle((element, selector) => {
    const first = element.querySelector(selector)!;
    const places = [first.getBoundingClientRect().top];
    let lists = 0;
    const note = () => {
      const now = element.querySelector(selector);
      places.push(now === first ? first.getBoundingClientRect().top : NaN);
    };
    new MutationObserver((changes) => {
      for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
        if (node instanceof Element && node.querySelector(selector)) lists++;
      }
      note();
    }).observe(element, { childList: true, characterData: true, subtree: true });
    element.parentElement!.addEventListener("scroll", note);
    return { read: () => (note(), { moved: Math.max(...places.map((top) => Math.abs(top - places[0]!))), lists }) };
  }, NUMBER);
  return {
    /** Not by a point since the start, always the same element, and a screen reader has not read the list again. */
    expectNoMovement: async () => expect(await watch.evaluate((one) => one.read())).toEqual({ moved: 0, lists: 0 }),
  };
}
