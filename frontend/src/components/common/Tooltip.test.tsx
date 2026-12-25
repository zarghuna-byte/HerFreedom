import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { Tooltip } from "./Tooltip";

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
