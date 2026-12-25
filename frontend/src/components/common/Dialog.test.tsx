import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Tooltip } from "./Tooltip";

afterEach(() => {
  vi.restoreAllMocks();
});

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

/** A dialog whose button, once pressed, is replaced by a link or disables itself. */
function SaveStep({ afterwards }: { afterwards: "gone" | "disabled" }) {
  const [open, setOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Steps">
        {pressed && afterwards === "gone" ? (
          <a href="#next">Saved</a>
        ) : (
          <button disabled={pressed} onClick={() => setPressed(true)}>
            Save step
          </button>
        )}
      </Dialog>
    </>
  );
}

test.each(["gone", "disabled"] as const)("Tab stays inside when the focused control is %s", async (afterwards) => {
  const user = userEvent.setup();
  render(<SaveStep afterwards={afterwards} />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.click(screen.getByRole("button", { name: "Save step" }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
});

test.each(["gone", "disabled"] as const)("Escape still closes when the focused control is %s", async (afterwards) => {
  const user = userEvent.setup();
  render(<SaveStep afterwards={afterwards} />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.click(screen.getByRole("button", { name: "Save step" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open" }));
});

test.each([
  ["the checked radio", "Drive", "Drive"],
  ["the first radio when none is checked", undefined, "Walk"],
])("Tab moves on from %s at the end of the dialog", async (_name, checked, stop) => {
  const user = userEvent.setup();
  render(
    <>
      <Dialog open onClose={() => {}} title="Mode">
        {["Walk", "Drive", "Bus"].map((mode) => (
          <label key={mode}>
            <input type="radio" name="mode" defaultChecked={mode === checked} />
            {mode}
          </label>
        ))}
      </Dialog>
      <a href="#outside">Outside</a>
    </>,
  );
  const close = screen.getByRole("button", { name: "Close" });
  const radio = screen.getByLabelText(stop);
  radio.focus();
  await user.tab();
  expect(document.activeElement).toBe(close);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(radio);
});

test("focus returns to the page when two dialogs close together", async () => {
  function Contact() {
    const [editing, setEditing] = useState(false);
    const [confirming, setConfirming] = useState(false);
    return (
      <>
        <Button onClick={() => setEditing(true)}>Edit contact</Button>
        <Dialog open={editing} onClose={() => setEditing(false)} title="Contact">
          <Button onClick={() => setConfirming(true)}>Delete contact</Button>
          <Dialog open={confirming} onClose={() => setConfirming(false)} title="Delete this contact?">
            <Button
              onClick={() => {
                setConfirming(false);
                setEditing(false);
              }}
            >
              Yes, delete
            </Button>
          </Dialog>
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  render(<Contact />);
  await user.click(screen.getByRole("button", { name: "Edit contact" }));
  await user.click(screen.getByRole("button", { name: "Delete contact" }));
  await user.click(screen.getByRole("button", { name: "Yes, delete" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit contact" }));
});

test("focus moves on, and later returns to the page, when one dialog replaces another", async () => {
  function Steps() {
    const [step, setStep] = useState(0);
    return (
      <>
        <Button onClick={() => setStep(1)}>Start</Button>
        <Dialog open={step === 1} onClose={() => setStep(0)} title="Step 1">
          <Button onClick={() => setStep(2)}>Next step</Button>
        </Dialog>
        <Dialog open={step === 2} onClose={() => setStep(0)} title="Step 2">
          Last one
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  const { container } = render(<Steps />);
  await user.click(screen.getByRole("button", { name: "Start" }));
  await user.click(screen.getByRole("button", { name: "Next step" }));
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Step 2" }));
  expect(container.hasAttribute("inert")).toBe(true);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(container.hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Start" }));
});

test("the page stays closed off when the lower of two dialogs closes first", async () => {
  function Page() {
    const [lower, setLower] = useState(false);
    const [upper, setUpper] = useState(false);
    return (
      <>
        <Button onClick={() => setLower(true)}>Open lower</Button>
        <Dialog open={lower} onClose={() => setLower(false)} title="Lower">
          <Button onClick={() => setUpper(true)}>Open upper</Button>
        </Dialog>
        <Dialog open={upper} onClose={() => setUpper(false)} title="Upper">
          <Button onClick={() => setLower(false)}>Close lower</Button>
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  const { container } = render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open lower" }));
  await user.click(screen.getByRole("button", { name: "Open upper" }));
  await user.click(screen.getByRole("button", { name: "Close lower" }));
  expect(container.hasAttribute("inert")).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close lower" }));
  await user.keyboard("{Escape}");
  expect(container.hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open lower" }));
});

test("autoFocus also works in StrictMode, where effects run twice", async () => {
  function Password() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Delete account</Button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Delete your account?">
          <input aria-label="Password" autoFocus />
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  render(
    <StrictMode>
      <Password />
    </StrictMode>,
  );
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete account" }));
});

test("clicks, keys and form submits in a dialog stay out of the page around its opener", async () => {
  const onPage = vi.fn((event: React.SyntheticEvent) => event.preventDefault());
  const onDialogSubmit = vi.fn((event: React.SyntheticEvent) => event.preventDefault());
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <form onSubmit={onPage} onClick={onPage} onKeyDown={onPage}>
      <Dialog open onClose={onClose} title="Contact">
        <form onSubmit={onDialogSubmit}>
          <input aria-label="Name" />
          <Button type="submit">Save</Button>
        </form>
      </Dialog>
    </form>,
  );
  await user.type(screen.getByLabelText("Name"), "Amna{Enter}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onDialogSubmit).toHaveBeenCalledTimes(2);
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onPage).not.toHaveBeenCalled();
});

test("a control in the dialog can use Escape itself", async () => {
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <Dialog open onClose={onClose} title="Search">
      <input aria-label="Place" onKeyDown={(event) => event.key === "Escape" && event.preventDefault()} />
    </Dialog>,
  );
  screen.getByLabelText("Place").focus();
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  await user.tab({ shift: true });
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
});

test("focus stays in the lower dialog when the button that opened the upper one is gone", async () => {
  function Contact() {
    const [confirming, setConfirming] = useState(false);
    const [deleted, setDeleted] = useState(false);
    return (
      <Dialog open onClose={() => {}} title="Contact">
        {!deleted && <Button onClick={() => setConfirming(true)}>Delete number</Button>}
        <Dialog open={confirming} onClose={() => setConfirming(false)} title="Delete this number?">
          <Button
            onClick={() => {
              setDeleted(true);
              setConfirming(false);
            }}
          >
            Yes, delete
          </Button>
        </Dialog>
      </Dialog>
    );
  }
  const user = userEvent.setup();
  render(<Contact />);
  await user.click(screen.getByRole("button", { name: "Delete number" }));
  await user.click(screen.getByRole("button", { name: "Yes, delete" }));
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Contact" }));
});

test("focus returns to a map shape that opened the dialog", async () => {
  function CrashMap() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <svg>
          <circle role="button" aria-label="3 crashes" tabIndex={0} r={9} onClick={() => setOpen(true)} />
        </svg>
        <Dialog open={open} onClose={() => setOpen(false)} title="Crashes">
          Three crashes
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  render(<CrashMap />);
  const shape = screen.getByRole("button", { name: "3 crashes" });
  shape.focus();
  await user.click(shape);
  expect(document.activeElement).toBe(screen.getByRole("dialog"));
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(shape);
});

test("the upper of two dialogs that open in the same moment gets the focus", async () => {
  // jsdom can focus an element inside an inert one. Browsers cannot.
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
    if (!this.closest("[inert]")) focus.call(this);
  });
  function Both() {
    const [lower, setLower] = useState(false);
    const [upper, setUpper] = useState(false);
    return (
      <>
        <Button
          onClick={() => {
            setLower(true);
            setUpper(true);
          }}
        >
          Open both
        </Button>
        <Dialog open={lower} onClose={() => setLower(false)} title="Lower" children="Below" />
        <Dialog open={upper} onClose={() => setUpper(false)} title="Upper" children="On top" />
      </>
    );
  }
  const user = userEvent.setup();
  render(<Both />);
  await user.click(screen.getByRole("button", { name: "Open both" }));
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Upper" }));
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Lower" }));
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open both" }));
});

test("a focused element does not hide under the title, however tall that is", () => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(280); // jsdom has no layout
  render(<Dialog open onClose={() => {}} title="Emergency numbers" children="Numbers" />);
  expect(parseFloat(screen.getByRole("dialog").style.scrollPaddingTop)).toBeGreaterThan(280);
});
