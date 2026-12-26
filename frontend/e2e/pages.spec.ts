import { moderator } from "./accounts";
import { PAGES } from "./pages";
import { checkPage, expect, test } from "./test";

for (const { path, title, as, heading, error } of PAGES) {
  test(`the checks on ${path}${as ? ` for a ${as}` : ""}`, async ({ newPerson, watch }) => {
    if (error) watch.expectError(error);
    const page = await newPerson(as && moderator);
    await page.goto(path);
    await expect(page).toHaveTitle(path === "/" ? title : `${title} | SheRoute`);
    if (heading) await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await checkPage(page);
  });
}
