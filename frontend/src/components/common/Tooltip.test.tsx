import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { Tooltip } from "./Tooltip";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "elementsFromPoint"); // jsdom has none, one test adds it
});

const TEXT = "How much of the area is mapped.";

function renderTooltip() {
  render(
    <p>
      Coverage <Tooltip term="coverage">{TEXT}</Tooltip> of streets
    </p>,
  );
  return { user: userEvent.setup(), button: screen.getByRole("button", { name: "About coverage" }) };
}

const shown = () => screen.queryByRole("tooltip")?.textContent;

test("the keyboard opens and closes it", async () => {
  const { user, button } = renderTooltip();
  expect(shown()).toBeUndefined();
  await user.tab();
  expect(document.activeElement).toBe(button);
  expect(shown()).toBe(TEXT);
  await user.keyboard("{Escape}");
  expect(shown()).toBeUndefined();
  await user.keyboard("{Enter}");
  expect(shown()).toBe(TEXT);
  await user.tab();
  expect(shown()).toBeUndefined();
});

test("the mouse opens it and can move onto the text", async () => {
  const { user, button } = renderTooltip();
  await user.hover(button);
  expect(shown()).toBe(TEXT);
  await user.hover(screen.getByRole("tooltip"));
  expect(shown()).toBe(TEXT);
  await user.unhover(screen.getByRole("tooltip"));
  expect(shown()).toBeUndefined();
});

test("the mouse can take the short way to the text, across the page beside the button", async () => {
  const { user, button } = renderTooltip();
  const beside = button.closest("p")!;
  await user.hover(button);
  await user.hover(beside);
  expect(shown()).toBe(TEXT);
  await user.hover(screen.getByRole("tooltip"));
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(shown()).toBe(TEXT);

  // Back to the button in the same way, and then away.
  await user.hover(button);
  await user.hover(beside);
  await waitFor(() => expect(shown()).toBeUndefined());
});

test("it stays open for the keyboard when the mouse goes away", async () => {
  const { user, button } = renderTooltip();
  await user.tab();
  await user.hover(button);
  await user.hover(button.closest("p")!);
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(shown()).toBe(TEXT);
});

test("Escape closes it when only the mouse is on it", async () => {
  const { user, button } = renderTooltip();
  await user.hover(button);
  await user.keyboard("{Escape}");
  expect(shown()).toBeUndefined();
});

test("a tap opens it and a tap elsewhere closes it", async () => {
  const { user, button } = renderTooltip();
  await user.pointer({ keys: "[TouchA]", target: button });
  expect(shown()).toBe(TEXT);
  await user.pointer({ keys: "[TouchA]", target: document.body });
  expect(shown()).toBeUndefined();
});

test("the button is described by the text, also while it is hidden", () => {
  const { button } = renderTooltip();
  expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toBe(TEXT);
});

/** jsdom has no layout. This gives a place to a dialog, the button and a text that is 120 by 80. */
function renderInDialog(dialog: { top: number; bottom: number }, buttonTop: number) {
  const place = { buttonTop };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const role = this.getAttribute("role");
    if (role === "dialog") return new DOMRect(0, dialog.top, 500, dialog.bottom - dialog.top);
    if (role === "tooltip") return new DOMRect(parseFloat(this.style.left) || 0, parseFloat(this.style.top) || 0, 120, 80);
    return new DOMRect(200, place.buttonTop, 44, 44);
  });
  render(
    <div role="dialog" aria-label="Details">
      <Tooltip term="coverage">{TEXT}</Tooltip>
    </div>,
  );
  return place;
}

const textTop = () => screen.getByRole("tooltip").getBoundingClientRect().top;

test.each([
  ["below when there is room in the dialog", { top: 100, bottom: 500 }, 200, 244],
  ["above when it would pass the bottom of the dialog", { top: 100, bottom: 500 }, 440, 360],
  ["below, past the edge, when the dialog is too short", { top: 300, bottom: 420 }, 340, 384],
  ["above, past the edge, when a short dialog is at the bottom of the screen", { top: 640, bottom: 768 }, 690, 610],
])("the text opens %s", async (_name, dialog, buttonTop, expected) => {
  renderInDialog(dialog, buttonTop); // the window is 768 high
  await userEvent.tab();
  expect(textTop()).toBe(expected);
});

test("the text stays on the screen when there is no room above or below the button", async () => {
  vi.stubGlobal("innerHeight", 150);
  renderInDialog({ top: 10, bottom: 150 }, 60);
  await userEvent.tab();
  expect(textTop()).toBe(70);
});

/** The style sheet keeps this much room for the bar and the buttons at the bottom of the screen. */
function keepRoomAtTheBottom(room: string) {
  const { getComputedStyle } = window;
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
    element === document.documentElement
      ? ({ scrollPaddingBottom: room, getPropertyValue: () => "" } as unknown as CSSStyleDeclaration)
      : getComputedStyle.call(window, element, pseudo),
  );
}

test("the text of a page stays above the bar at the bottom of the screen", async () => {
  keepRoomAtTheBottom("200px");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this === document.documentElement) return new DOMRect(0, 0, 500, 5000);
    if (this.getAttribute("role") !== "tooltip") return new DOMRect(200, 460, 44, 44);
    return new DOMRect(parseFloat(this.style.left) || 0, parseFloat(this.style.top) || 0, 120, 80);
  });
  renderTooltip();
  await userEvent.tab();
  expect(textTop()).toBe(380); // above the button, because 504 to 584 is not free: 768 - 200 = 568
});

test("a text that is higher than the free room scrolls by itself, also with the arrow keys", async () => {
  keepRoomAtTheBottom("200px");
  const { user } = renderTooltip();
  await user.tab();
  const text = screen.getByRole("tooltip");
  expect(text.style.maxHeight).toBe("568px");
  expect(text.className).toContain("overflow-y-auto");
  vi.spyOn(text, "scrollHeight", "get").mockReturnValue(900);
  vi.spyOn(text, "clientHeight", "get").mockReturnValue(568);
  await user.keyboard("{ArrowDown}");
  expect(text.scrollTop).toBeGreaterThan(0);
  await user.keyboard("{ArrowUp}");
  expect(text.scrollTop).toBe(0);
});

test("the text is not wider than the screen, also when large text makes it wide", () => {
  renderTooltip(); // jsdom has no layout, so this can only look for the limit
  expect(screen.getByRole("tooltip", { hidden: true }).className).toMatch(/ max-w-\[min\(\d+rem,calc\(100vw-/);
});

test("the text follows the button, and is hidden while the button is scrolled out of sight", async () => {
  let inSight = true;
  document.elementsFromPoint = () => (inSight ? [screen.getByRole("button")] : []);
  const place = renderInDialog({ top: 100, bottom: 500 }, 200);
  await userEvent.tab();
  const text = screen.getByRole("tooltip");
  place.buttonTop = 150;
  await waitFor(() => expect(textTop()).toBe(194));
  inSight = false;
  await waitFor(() => expect(text.style.visibility).toBe("hidden"));
  inSight = true;
  await waitFor(() => expect(text.style.visibility).toBe(""));
});

test("nothing keeps running once the text is closed", async () => {
  const { user } = renderTooltip();
  await user.tab();
  await user.keyboard("{Escape}");
  const nextFrame = vi.spyOn(window, "requestAnimationFrame");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(nextFrame).not.toHaveBeenCalled();
});
