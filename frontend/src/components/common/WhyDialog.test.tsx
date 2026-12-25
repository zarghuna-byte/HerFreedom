import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { WhyDialog } from "./WhyDialog";

function renderOnPage() {
  render(
    <>
      <a href="#before">Before</a>
      <WhyDialog
        title="Distance"
        what="The length of this route."
        why="We added up every street."
        reliability={<a href="#source">OpenStreetMap</a>}
      />
      <a href="#after">After</a>
    </>,
  );
  return userEvent.setup();
}

test("it is closed at first and then answers the three questions", async () => {
  const user = renderOnPage();
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: /Why am I seeing this/ }));
  const dialog = screen.getByRole("dialog", { name: "Distance" });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
    "What this shows",
    "Why you see it",
    "How complete the data is",
  ]);
});

test("it traps focus", async () => {
  const user = renderOnPage();
  await user.click(screen.getByRole("button", { name: /Why am I seeing this/ }));
  const dialog = screen.getByRole("dialog");
  const close = screen.getByRole("button", { name: "Close" });
  const last = screen.getByRole("link", { name: "OpenStreetMap" });
  expect(document.activeElement).toBe(dialog);

  await user.tab({ shift: true }); // backwards from the start
  expect(document.activeElement).toBe(last);
  await user.tab(); // forwards from the end
  expect(document.activeElement).toBe(close);
  await user.tab();
  expect(document.activeElement).toBe(last);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(close);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(last);
});

test("Escape closes it and returns focus", async () => {
  const user = renderOnPage();
  const opener = screen.getByRole("button", { name: /Why am I seeing this/ });
  opener.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog")).toBeDefined();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("the close button closes it and returns focus", async () => {
  const user = renderOnPage();
  const opener = screen.getByRole("button", { name: /Why am I seeing this/ });
  await user.click(opener);
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});
