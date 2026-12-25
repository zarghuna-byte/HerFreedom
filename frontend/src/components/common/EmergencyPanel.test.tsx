import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import contacts from "../../content/emergency-contacts.json";
import { renderApp, stubMe } from "../../test-utils";
import { type EmergencyContact, EmergencyContactList } from "./EmergencyPanel";

const UNCONFIRMED = "Listed by third parties. Not confirmed.";

const contact = (changes: Partial<EmergencyContact>): EmergencyContact => ({
  id: "help",
  name: "Help line",
  number: "0800-12345",
  for: "Advice",
  hours_note: "The page gives no hours.",
  source_url: "https://www.example.org/contact?page=5",
  checked_on: "2026-03-04",
  confirmed: true,
  ...changes,
});

test.each(["/app/route", "/"])("with no network, the panel on %s still lists every number", async (path) => {
  stubMe("offline");
  const { user } = renderApp(path);
  await user.click(await screen.findByRole("button", { name: "Emergency" }));
  const panel = within(screen.getByRole("dialog", { name: "Emergency numbers" }));
  const items = panel.getAllByRole("listitem");
  expect(items).toHaveLength(contacts.length);
  contacts.forEach((expected, index) => {
    const item = within(items[index]!);
    const call = item.getByRole("link", { name: new RegExp(`Call ${expected.name}`) });
    expect(call.textContent).toContain(expected.number);
    expect(call.getAttribute("href")).toBe(`tel:${expected.number.replaceAll("-", "")}`);
    expect(item.getByText(expected.for)).toBeDefined();
    expect(item.getByText(expected.hours_note)).toBeDefined();
    expect(item.queryByText(UNCONFIRMED) === null).toBe(expected.confirmed);
  });
  expect(panel.getByText(/SheRoute does not contact these services/)).toBeDefined();
});

test("only a number that is not confirmed carries the label", () => {
  render(<EmergencyContactList contacts={[contact({ id: "a", confirmed: false }), contact({ id: "b" })]} />);
  const [unconfirmed, confirmed] = screen.getAllByRole("listitem");
  expect(within(unconfirmed!).getByText(UNCONFIRMED)).toBeDefined();
  expect(within(confirmed!).queryByText(UNCONFIRMED)).toBeNull();
});

test("each contact shows when it was checked and where it comes from", () => {
  render(<EmergencyContactList contacts={[contact({})]} />);
  expect(screen.getByText("4 March 2026").getAttribute("datetime")).toBe("2026-03-04");
  const source = screen.getByRole("link", { name: /example\.org/ });
  expect(source.getAttribute("href")).toBe("https://www.example.org/contact?page=5");
  expect(source.getAttribute("rel")).toBe("noreferrer");
});

test("the number can be copied", async () => {
  const user = userEvent.setup();
  render(<EmergencyContactList contacts={[contact({})]} />);
  await user.click(screen.getByRole("button", { name: "Copy the number of Help line" }));
  expect(await navigator.clipboard.readText()).toBe("0800-12345");
  expect(screen.getByRole("status").textContent).toBe("Copied");
});

test("a browser that does not allow copying says so", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
  render(<EmergencyContactList contacts={[contact({})]} />);
  await user.click(screen.getByRole("button", { name: "Copy the number of Help line" }));
  expect(screen.getByRole("status").textContent).toBe("Copying is blocked in this browser");
});
