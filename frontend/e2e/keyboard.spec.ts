import type { Page } from "@playwright/test";

import { expect, tabTo, test } from "./test";

declare global {
  interface Window {
    pointerEvents: string[];
  }
}

test("SafeRoute works with the keyboard alone, from the address bar to the details of a route", async ({ page }) => {
  // Keeps the test honest: a step that needs a mouse or a finger would show up here.
  await page.addInitScript(() => {
    window.pointerEvents = [];
    for (const type of ["pointerdown", "mousedown", "touchstart"]) {
      window.addEventListener(type, () => window.pointerEvents.push(type), true);
    }
  });
  const { keyboard } = page;
  await page.goto("/app/route");
  await expect(page.getByRole("heading", { name: "SafeRoute" })).toBeVisible();

  await tabTo(page.getByRole("link", { name: "Skip to main content" }));
  await keyboard.press("Enter");
  await choosePlaceWithKeys(page, "Start", "University Town");
  await choosePlaceWithKeys(page, "Destination", "Saddar Bazar");

  await tabTo(page.getByRole("radio", { name: "Walk" }));
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Drive" })).toBeChecked();
  await keyboard.press("ArrowUp");
  await tabTo(page.getByRole("radio", { name: "Balanced" }));

  await tabTo(page.getByRole("button", { name: "Compare routes" }));
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Routes", exact: true })).toBeFocused();

  const option = page.getByRole("article", { name: "Option B" });
  const choose = option.getByRole("button", { name: "Show option B on the map" });
  await expect(choose).toHaveAttribute("aria-pressed", "false");
  await tabTo(choose);
  await keyboard.press("Enter");
  await expect(choose).toHaveAttribute("aria-pressed", "true");

  const why = option.getByRole("button", { name: "Why am I seeing this?" });
  await tabTo(why);
  await keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Option B" });
  await expect(dialog.getByRole("heading", { name: "How complete the data is" })).toBeVisible();
  await keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(why).toBeFocused();

  await tabTo(option.locator("summary").filter({ hasText: "Streets on this route" }));
  await keyboard.press("Enter");
  const streets = option.getByRole("radiogroup", { name: /^Streets of option B/ }).getByRole("radio");
  await tabTo(streets.first());
  await keyboard.press("ArrowDown");
  await expect(streets.nth(1)).toBeChecked();
  await expect(page.getByText("Marked on the map")).toBeVisible();

  expect(await page.evaluate(() => window.pointerEvents)).toEqual([]);
});

async function choosePlaceWithKeys(page: Page, label: string, name: string) {
  const field = page.getByRole("combobox", { name: label, exact: true });
  await tabTo(field);
  await page.keyboard.type(name);
  await expect(page.getByRole("option", { name }).first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(field).toHaveValue(name);
}
