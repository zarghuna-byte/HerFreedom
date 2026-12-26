/** Signing in brings her back to where she was, and signing out takes everything of hers from the screen. */

import type { Page } from "@playwright/test";

import { newAccount, newEmail, PASSWORD } from "./accounts";
import { ask, checkPage, choosePlace, expect, inTwoHours, openPage, ready, test } from "./test";

test("signing in from Check-in leads back there, also after a wrong password and without a network", async ({
  page,
  context,
  watch,
}) => {
  watch.expectError(/status of 401 .*\/api\/auth\/login\)$/);
  watch.expectError(/ERR_INTERNET_DISCONNECTED/);
  const email = newEmail();
  await newAccount("Amina", email);
  await page.goto("/app/check-in");
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();

  await signIn(page, email, "not her password"); // once only, because the server counts them
  await expect(page.getByText("The email or password is not right.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue(email);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await checkPage(page);

  await context.setOffline(true);
  await signIn(page, email);
  await expect(page.getByText("Check your internet connection and try again.")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(PASSWORD);
  await context.setOffline(false);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(page).toHaveURL("/app/check-in");
  await expect(page.getByRole("combobox", { name: "Where are you going?" })).toBeVisible();
});

test("the destination of a route that a guest has compared comes with her through signing in", async ({ page }) => {
  const email = newEmail();
  await newAccount("Amina", email);
  await page.goto("/app/route");
  await choosePlace(page, "Start", "University Town");
  await choosePlace(page, "Destination", "Saddar Bazar");
  await page.getByRole("button", { name: "Compare routes" }).click();
  await page.getByRole("button", { name: "Start a check-in for this trip" }).click();
  await expect(page.getByText("Your destination, Saddar Bazar, is filled in after you sign in here.")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await signIn(page, email);

  await expect(page).toHaveURL("/app/check-in");
  await expect(page.getByRole("combobox", { name: "Where are you going?" })).toHaveValue("Saddar Bazar");
});

test("after signing out, nothing of her is on the screen, not with Back and not for the next person", async ({
  newPerson,
}) => {
  const email = newEmail();
  const hers = ["Zarmina", email, "Hira", "Hayatabad", "Gulbahar Park"];
  const page = await newPerson(await newAccount("Zarmina", email));
  await page.goto("/app/settings");
  await page.getByRole("checkbox", { name: "Keep my recent routes" }).click();
  await expect(page.getByText("Route history is on.")).toBeVisible();
  await openPage(page, "SafeRoute");
  await choosePlace(page, "Start", "Gulbahar Park");
  await choosePlace(page, "Destination", "Saddar Bazar");
  await page.getByRole("button", { name: "Compare routes" }).click();
  await expect(page.getByRole("button", { name: "Start a check-in for this trip" })).toBeVisible();
  await page.goto("/app/check-in");
  await choosePlace(page, "Where are you going?", "Hayatabad");
  await page.getByLabel("When do you expect to arrive?").fill(inTwoHours());
  await page.getByRole("button", { name: "Start trip" }).click();
  await expect(page.getByRole("heading", { name: "Your trip to Hayatabad" })).toBeVisible();
  await page.getByRole("button", { name: "Chat with Rumi" }).click();
  await ask(page, "My name is Zarmina");
  await expect(page.getByRole("log").getByText("I do not know the answer to that.")).toBeVisible();
  await page.getByRole("button", { name: "Minimise chat" }).click();
  await openPage(page, "Command Center");
  await expect(page.getByRole("heading", { name: "Your trip to Hayatabad" })).toBeVisible();
  await expect(page.getByText(/^From Gulbahar Park to Saddar Bazar/)).toBeVisible();
  await openPage(page, "Settings & Privacy");
  await page.getByRole("button", { name: "Add a contact" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Hira");
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByText("Hira", { exact: true }).first()).toBeVisible();

  const otherTab = await page.context().newPage();
  await otherTab.goto("/app/settings");
  await expect(otherTab.getByText(email)).toBeVisible();
  await expect(otherTab.getByText("Hira", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out on this device")).toBeVisible();
  const inThisTab = await lookFor(page, hers);
  await inThisTab.expectNone();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Sign in to see your trip" })).toBeVisible();
  await inThisTab.expectNone();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Sign in to start a trip" })).toBeVisible();
  await inThisTab.expectNone();
  await page.getByRole("button", { name: "Chat with Rumi" }).click();
  await expect(page.getByRole("note")).toBeVisible();
  await inThisTab.expectNone();
  await page.getByRole("button", { name: "Minimise chat" }).click();

  // No answer about the contacts, because that would also say that nobody is signed in. The check of the account must
  // be enough.
  await otherTab.route("**/api/contacts", () => {});
  await comeBackTo(otherTab);
  await expect(otherTab.getByText("You are signed out on this device")).toBeVisible();
  await otherTab.unroute("**/api/contacts");
  const inOtherTab = await lookFor(otherTab, hers);
  await inOtherTab.expectNone();

  const nextEmail = newEmail();
  await newAccount("Palwasha", nextEmail);
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await signIn(page, nextEmail);
  await expect(page.getByRole("combobox", { name: "Where are you going?" })).toHaveValue("");
  await inThisTab.expectNone();
  await openPage(page, "Command Center");
  await expect(page.getByRole("heading", { name: "You have no open trip" })).toBeVisible();
  await inThisTab.expectNone();
  await openPage(page, "Settings & Privacy");
  await expect(page.getByText(nextEmail)).toBeVisible();
  await expect(page.getByText("You have no trusted contacts yet")).toBeVisible();
  await inThisTab.expectNone();

  await comeBackTo(otherTab);
  await expect(otherTab.getByText(nextEmail)).toBeVisible();
  await expect(otherTab.getByText("You have no trusted contacts yet")).toBeVisible();
  await inOtherTab.expectNone();
});

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** She looks at this tab again. The browser of the tests shows all tabs at once, so it does not say this by itself. */
const comeBackTo = (tab: Page) => tab.evaluate(() => void window.dispatchEvent(new Event("visibilitychange")));

/** Looks at each picture that the page draws from now on, so that also what is there only for a moment counts. */
async function lookFor(page: Page, words: string[]) {
  const look = await page.evaluateHandle((words) => {
    const seen = new Set<string>();
    function look() {
      const boxes = [...document.querySelectorAll<HTMLInputElement>("input, textarea")].map(({ value }) => value);
      const all = [document.documentElement.outerHTML, ...boxes].join("\n");
      for (const word of words) if (all.includes(word)) seen.add(word);
      return [...seen];
    }
    const next = () => (look(), requestAnimationFrame(next));
    next();
    return look;
  }, words);
  return {
    async expectNone() {
      await ready(page);
      expect(await look.evaluate((look) => look()), "What the page still showed of her").toEqual([]);
    },
  };
}
