// In its own file, because the page acts on the address only once after it is loaded.
import { screen, waitFor, within } from "@testing-library/react";
import { expect, onTestFinished, test } from "vitest";

import { renderApp, stubMe } from "../../test-utils";

test("the address of a section opens there, and going back later does not jump there again", async () => {
  const scrolledTo: Element[] = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this); // jsdom cannot scroll and has no such function
  };
  onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
  stubMe("guest");
  const { user, router } = renderApp("/#how-it-works");

  const heading = await screen.findByRole("heading", { name: "How SheRoute works" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(scrolledTo.at(-1)!.id).toBe("how-it-works");

  // She reads on, opens a page and comes back. The router then restores the place where she was.
  await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Nearby Help" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/help"));
  await router.navigate(-1);
  await screen.findByRole("heading", { name: "How SheRoute works" });
  expect(document.activeElement).not.toBe(screen.getByRole("heading", { name: "How SheRoute works" }));
});
