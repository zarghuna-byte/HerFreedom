import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import contacts from "../../content/emergency-contacts.json";
import { renderApp, stubMe } from "../../test-utils";
import { EmergencyCalls, type EmergencyContact, EmergencyContactList } from "./EmergencyPanel";

const slowPage = vi.hoisted(() => ({ wait: async () => {} }));
vi.mock("../../pages/SafetyMap", async () => {
  await slowPage.wait();
  return { default: () => <h1>The slow page</h1> };
});

const UNCONFIRMED = "Not confirmed on a government page.";

const contact = (changes: Partial<EmergencyContact>): EmergencyContact => ({
  id: "help",
  name: "Help line",
  number: "0800-12345",
  for: "Advice",
  hours_label: null,
  hours_note: "The page gives no hours.",
  hours_source_url: null,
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
    if (expected.hours_label) expect(item.getByText(expected.hours_label)).toBeDefined();
    expect(item.queryByText(UNCONFIRMED) === null).toBe(expected.confirmed);
  });
  // After the list: with large text on a phone, a paragraph above it leaves no room for the first number.
  const note = panel.getByText(/SheRoute does not contact these services/);
  expect(items.at(-1)!.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("only a number that is not confirmed carries the label", () => {
  render(<EmergencyContactList contacts={[contact({ id: "a", confirmed: false }), contact({ id: "b" })]} />);
  const [unconfirmed, confirmed] = screen.getAllByRole("listitem");
  expect(within(unconfirmed!).getByText(UNCONFIRMED)).toBeDefined();
  expect(within(confirmed!).queryByText(UNCONFIRMED)).toBeNull();
});

test("the short list has two calls, and a number that is not confirmed carries the label there too", () => {
  const police = contact({ id: "uk-emergency-999", name: "UK emergency services", number: "999" });
  const rescue = contact({ id: "uk-emergency-112", name: "UK emergency services", number: "112", confirmed: false });
  render(<EmergencyCalls contacts={[contact({}), police, rescue]} />);
  const calls = screen.getAllByRole("link");
  expect(calls.map((call) => call.textContent)).toEqual(["Call UK emergency services 999", "Call UK emergency services 112"]);
  expect(calls.map((call) => call.getAttribute("href"))).toEqual(["tel:999", "tel:112"]);
  expect(screen.getAllByText(UNCONFIRMED)).toHaveLength(1);
  expect(calls[1]!.parentElement!.textContent).toContain(UNCONFIRMED);
});

test("each contact shows when it was checked and where it comes from", () => {
  render(<EmergencyContactList contacts={[contact({})]} />);
  expect(screen.getByText("4 March 2026").getAttribute("datetime")).toBe("2026-03-04");
  const source = screen.getByRole("link", { name: /example\.org/ });
  expect(source.getAttribute("href")).toBe("https://www.example.org/contact?page=5");
  expect(source.getAttribute("rel")).toBe("noreferrer");
});

test("the hours carry a link to where they come from, if that is known", () => {
  const hours_source_url = "https://www.directory.example/list.pdf";
  render(
    <EmergencyContactList
      contacts={[contact({ id: "a", hours_source_url }), contact({ id: "b", hours_source_url: null })]}
    />,
  );
  const [known, unknown] = screen.getAllByRole("listitem").map((item) => within(item));
  const link = known!.getByRole("link", { name: /^directory\.example/ });
  expect(link.getAttribute("href")).toBe(hours_source_url);
  expect(link.getAttribute("rel")).toBe("noreferrer");
  expect(unknown!.getAllByRole("link")).toHaveLength(2); // the number and its source
});

test("hours that are not clear show before the number, without a press", () => {
  render(<EmergencyContactList contacts={[contact({ hours_label: "Hours not clear" })]} />);
  const label = screen.getByText("Hours not clear");
  expect(label.closest("details")).toBeNull();
  const call = screen.getByRole("link", { name: /^Call/ });
  expect(label.compareDocumentPosition(call)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("the panel stays open when a page with another layout arrives", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route");
  await user.click(await screen.findByRole("button", { name: "Emergency" }));
  const panel = screen.getByRole("dialog", { name: "Emergency numbers" });
  await act(() => router.navigate("/"));
  await screen.findByRole("link", { name: "Open app", hidden: true });
  expect(screen.getByRole("dialog", { name: "Emergency numbers" })).toBe(panel);
  expect(panel.contains(document.activeElement)).toBe(true);

  // The button that opened it is gone. The one of the new layout takes its place.
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Emergency" })));
});

test("the Back button closes the panel, and only then changes the page", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route", { browserHistory: true });
  await act(() => router.navigate("/t/some-token"));
  const pageIs = (path: string) => {
    expect(window.location.pathname).toBe(path);
    expect(router.state.location.pathname).toBe(path);
  };
  const openPanel = async () => user.click(await screen.findByRole("button", { name: "Emergency" }));

  await openPanel();
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  pageIs("/t/some-token");

  // Closing it in another way leaves no extra step behind.
  await openPanel();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  pageIs("/t/some-token");
  window.history.back();
  await waitFor(() => pageIs("/app/route"));
});

test("a page that is loading still arrives when the panel is opened and closed in the meantime", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route", { browserHistory: true });
  const button = await screen.findByRole("button", { name: "Emergency" });

  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  slowPage.wait = () => arrived;
  await user.click(screen.getByRole("link", { name: "Safety Map" }));
  await user.click(button);
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(router.state.navigation.state).toBe("loading");
  arrive();
  expect(await screen.findByRole("heading", { name: "The slow page" })).toBeDefined();
});

test("when a page arrives at the moment the panel closes, the address and the page still agree", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/t/some-token", { browserHistory: true });
  await screen.findByRole("heading", { level: 1 });
  await act(() => router.navigate("/app/route"));
  await user.click(await screen.findByRole("button", { name: "Emergency" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await act(() => router.navigate("/t/some-token"));
  // Closing the panel goes one step back. A browser can do that after the page has arrived. jsdom drops it.
  window.history.back();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(window.location.pathname).toBe(router.state.location.pathname);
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
