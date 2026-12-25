import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";

import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Tooltip } from "./Tooltip";

function Page() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <Button onClick={() => setOuter(true)}>Open outer</Button>
      <Dialog open={outer} onClose={() => setOuter(false)} title="Outer">
        <Tooltip term="coverage">How much of the area is mapped.</Tooltip>
        <Button onClick={() => setInner(true)}>Open inner</Button>
        <Dialog open={inner} onClose={() => setInner(false)} title="Inner">
          <input aria-label="Password" autoFocus />
        </Dialog>
      </Dialog>
    </>
  );
}

test("the page behind an open dialog cannot be used", async () => {
  const user = userEvent.setup();
  const { container } = render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open outer" }));
  expect(container.hasAttribute("inert")).toBe(true);
  expect(screen.getByRole("dialog").closest("[inert]")).toBeNull();
  await user.keyboard("{Escape}");
  expect(container.hasAttribute("inert")).toBe(false);
});

test("a click beside the panel does not close it or lose the focus", async () => {
  const user = userEvent.setup();
  render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open outer" }));
  const dialog = screen.getByRole("dialog");
  await user.click(dialog.parentElement!);
  expect(screen.getByRole("dialog")).toBe(dialog);
  expect(document.activeElement).toBe(dialog);
});

test("Escape closes only the dialog on top", async () => {
  const user = userEvent.setup();
  render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open outer" }));
  await user.click(screen.getByRole("button", { name: "Open inner" }));
  const outer = screen.getByRole("dialog", { name: "Outer" });
  expect(outer.closest("[inert]")).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Password")); // autoFocus wins

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
  expect(outer.closest("[inert]")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open inner" }));

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open outer" }));
});

test("Escape closes an open tooltip before the dialog around it", async () => {
  const user = userEvent.setup();
  render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open outer" }));
  await user.click(screen.getByRole("button", { name: "About coverage" }));
  expect(screen.getByRole("tooltip")).toBeDefined();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.getByRole("dialog")).toBeDefined();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
});
