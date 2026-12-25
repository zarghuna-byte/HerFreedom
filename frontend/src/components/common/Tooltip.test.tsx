import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { Tooltip } from "./Tooltip";

afterEach(() => {
  vi.restoreAllMocks();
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

test.each([
  ["below when there is room in the dialog", 200, "100%"],
  ["above when it would pass the bottom of the dialog", 460, "auto"],
])("the text opens %s", async (_name, buttonTop, top) => {
  // A dialog from 100 to 500 in a window that is 768 high, and a text that is 80 high.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "dialog" ? new DOMRect(0, 100, 500, 400) : new DOMRect(20, buttonTop, 44, 30);
  });
  render(
    <div role="dialog" aria-label="Details">
      <Tooltip term="coverage">{TEXT}</Tooltip>
    </div>,
  );
  await userEvent.tab();
  expect(screen.getByRole("tooltip").style.top).toBe(top);
});
