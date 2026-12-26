import { expect, ready, test } from "./test";

for (const path of ["/", "/app/route"]) {
  test(`the emergency numbers open without a network on ${path}`, async ({ page, context }) => {
    await page.goto(path);
    await ready(page);
    await context.setOffline(true);
    await page.getByRole("button", { name: "Emergency", exact: true }).click();
    const numbers = page.getByRole("dialog", { name: "Emergency numbers" });
    for (const number of ["1122", "15"]) {
      await expect(numbers.locator(`a[href="tel:${number}"]`)).toBeInViewport({ ratio: 1 });
    }
  });
}

test("the emergency numbers open on a page that did not load, because the network is gone", async ({
  page,
  context,
  watch,
  isMobile,
}) => {
  watch.expectError(/ERR_INTERNET_DISCONNECTED/);
  await page.goto("/app/route");
  await ready(page);
  await context.setOffline(true);
  await page.getByRole("link", { name: isMobile ? "Help" : "Nearby Help", exact: true }).click();
  await expect(page.getByText("We could not load this page.")).toBeVisible();
  await page.getByRole("button", { name: "Emergency", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Emergency numbers" }).locator('a[href="tel:1122"]')).toBeInViewport();
});
