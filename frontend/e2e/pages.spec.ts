import { PAGES } from "./pages";
import { checkPage, expect, ready, test } from "./test";

for (const { path, title, as, soon } of PAGES) {
  test(`the checks on ${path}`, async ({ newPerson }) => {
    const page = await newPerson(as);
    await page.goto(path);
    await expect(page).toHaveTitle(path === "/" ? title : `${title} | SheRoute`);
    await ready(page);
    test.skip(!!soon && (await page.getByText("Coming in this build").isVisible()), "This page is not built yet");
    await checkPage(page);
  });
}
