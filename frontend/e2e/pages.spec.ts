import { moderator } from "./accounts";
import { PAGES } from "./pages";
import { checkPage, expect, ready, test } from "./test";

for (const { path, title, as, heading, error, soon } of PAGES) {
  test(`the checks on ${path}${as ? ` for a ${as}` : ""}`, async ({ newPerson, watch }) => {
    if (error) watch.expectError(error);
    const page = await newPerson(as && moderator);
    await page.goto(path);
    await expect(page).toHaveTitle(path === "/" ? title : `${title} | SheRoute`);
    await ready(page);
    if (soon) {
      test.skip(await page.getByText("Coming in this build").isVisible(), "This page is not built yet");
      throw new Error(`${path} is built now. Take away its mark \`soon\` in pages.ts.`);
    }
    if (heading) await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await checkPage(page);
  });
}
