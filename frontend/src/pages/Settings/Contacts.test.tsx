import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import emergencyContacts from "../../content/emergency-contacts.json";
import { failure, signInRequired, stubServer } from "../../test-server";
import { ACCOUNT, comeBackToTheTab, describedBy, renderApp } from "../../test-utils";

type Contact = { id: string; name: string; phone: string | null };
const SANA: Contact = { id: "c1", name: "Sana", phone: "+447700900123" };
const BAD_PHONE =
  "Please check the phone number. Type it like 07700 900123, or start with + and the country code.";
const STOPPED = "Sharing is stopped. The link does not work any more.";
const TRIP = { id: "t1", share_enabled: true, notify_contact: false, contact_id: null };

beforeEach(() => localStorage.clear());

/** Keeps the contacts, as the backend does. */
function stubContacts(contacts: Contact[], answers: Record<string, (body: never) => unknown> = {}) {
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => contacts,
    "GET /api/trips/current": () => null,
    "POST /api/contacts": (body: Omit<Contact, "id">) => {
      contacts = [...contacts, { ...body, id: "new" }];
      return Response.json(contacts.at(-1), { status: 201 });
    },
    "PUT /api/contacts/c1": (body: Omit<Contact, "id">) => (contacts = [{ ...body, id: "c1" }])[0],
    "DELETE /api/contacts/c1": () => void (contacts = []),
    ...answers,
  });
  return server;
}

const name = () => screen.getByLabelText<HTMLInputElement>("Name");
const phone = () => screen.getByLabelText<HTMLInputElement>("Phone number (optional)");
const dialog = () => within(screen.getByRole("dialog"));

/** The dialog that deletes Sana, while a trip link works. */
async function openSharedTrip(answers: Record<string, (body: never) => unknown> = {}) {
  const server = stubContacts([SANA], { "GET /api/trips/current": () => TRIP, ...answers });
  const app = renderApp("/app/settings");
  await app.user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await dialog().findByText("Your trip link still works");
  return { server, ...app };
}

async function openForm() {
  const app = renderApp("/app/settings");
  await app.user.click(await screen.findByRole("button", { name: "Add a contact" }));
  return app;
}

test("the section says that SheRoute writes to one of them only if you turn on the overdue alert", async () => {
  stubContacts([]);
  renderApp("/app/settings");
  await screen.findByText("You have no trusted contacts yet");
  expect(screen.getByText(/SheRoute writes to one of them only if you turn on the overdue alert/).textContent).toContain("from your own phone");
});

test("a new contact appears in the list, and the focus goes back to the button", async () => {
  const server = stubContacts([]);
  const { user } = await openForm();
  expect(describedBy(phone())).toContain("07700 900123");
  expect(describedBy(phone())).toContain("0113 496 0000");
  await user.type(name(), "Sana");
  await user.type(phone(), "07700 900123");
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("Sana", { selector: "p" })).toBeDefined();
  expect(server.sent).toContainEqual({ request: "POST /api/contacts", body: { name: "Sana", phone: "07700 900123", email: null } });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a contact" }));
});

test("while a request keeps the dialog closed off from the page, she can still call for help", async () => {
  let answer!: (reply: unknown) => void;
  stubContacts([], { "POST /api/contacts": () => new Promise((resolve) => (answer = resolve)) });
  const { user } = await openForm();
  const calls = () => dialog().queryAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);
  await user.type(name(), "Sana");
  expect(calls()).toEqual([]);
  expect(dialog().getAllByRole("link", { hidden: true })).toHaveLength(2); // their place, so that nothing moves later

  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  const numberOf = (id: string) => emergencyContacts.find((contact) => contact.id === id)!.number;
  expect(calls()).toEqual([
    ["Call UK emergency services 999", `tel:${numberOf("uk-emergency-999")}`],
    ["Call UK emergency services 112", `tel:${numberOf("uk-emergency-112")}`],
  ]);

  await act(async () => answer(failure(500, "server_error", "Not now.")));
  expect(await dialog().findByText(/Not now\./)).toBeDefined();
  expect(calls()).toEqual([]); // the dialog can be closed again, and Emergency is behind it
});

test("the pressed button keeps its size while its words are shorter, so nothing moves under her finger", async () => {
  const size = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 142, 88));
  onTestFinished(() => size.mockRestore());
  const { user } = await openSharedTrip({
    "POST /api/trips/stop-sharing": () => failure(429, "rate_limited", "Please wait a little."),
    "DELETE /api/contacts/c1": () => new Promise(() => {}),
  });
  const stop = dialog().getByRole("button", { name: "Stop sharing my trip" });
  const send = dialog().getByRole("button", { name: "Delete contact" });
  expect([stop.style.minHeight, send.style.minHeight]).toEqual(["", ""]);
  await user.click(stop);
  expect([stop.style.minHeight, send.style.minHeight]).toEqual(["88px", ""]);
  await dialog().findByText(/Sharing did not stop/);
  await user.click(send);
  expect(send.textContent).toBe("Deleting…");
  expect(send.style.minHeight).toBe("88px");
});

test("the phone is optional", async () => {
  const server = stubContacts([]);
  const { user } = await openForm();
  await user.type(name(), "Sana");
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.sent).toContainEqual({ request: "POST /api/contacts", body: { name: "Sana", phone: null, email: null } });
  expect(screen.getByText("No phone number")).toBeDefined();
});

test("a phone number in the list stays on one line", async () => {
  stubContacts([{ ...SANA, phone: "+123456789012345" }]);
  renderApp("/app/settings");
  const number = await screen.findByText("+123456789012345");
  expect(number.className).toContain("whitespace-nowrap");
  expect(number.closest("li")!.className).toContain("@container"); // its size follows the width of the list
});

test("the form shows the longest phone number whole, also with large text on a small phone", async () => {
  stubContacts([{ ...SANA, phone: "+123456789012345" }]);
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Change Sana" }));
  // jsdom has no layout. With this size, 16 characters of 0.65em and the 1.75rem of the sides are as wide as the field.
  expect(phone().style.fontSize).toBe("min(1rem, 9.6cqw - 0.17rem)");
  expect(phone().closest(".\\@container")).not.toBeNull();
});

test("a missing name and a wrong phone number belong to their fields", async () => {
  const server = stubContacts([], { "POST /api/contacts": () => failure(422, "invalid_input", BAD_PHONE) });
  const { user } = await openForm();
  await user.type(phone(), "1122");
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  expect(describedBy(name())).toContain("Type a name.");
  expect(document.activeElement).toBe(name());
  expect(server.sent.map(({ request }) => request)).not.toContain("POST /api/contacts");

  await user.type(name(), "Sana");
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(describedBy(phone())).toContain(BAD_PHONE));
  await waitFor(() => expect(document.activeElement).toBe(phone()));
  expect(name().value).toBe("Sana");
  await user.type(phone(), "3");
  expect(phone().getAttribute("aria-invalid")).toBeNull();
});

test("changing a contact starts with what is there", async () => {
  const server = stubContacts([SANA]);
  const { user } = renderApp("/app/settings");
  const change = await screen.findByRole("button", { name: "Change Sana" });
  await user.click(change);
  expect([name().value, phone().value]).toEqual(["Sana", "+447700900123"]);
  await user.clear(phone());
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.sent).toContainEqual({ request: "PUT /api/contacts/c1", body: { name: "Sana", phone: null, email: null } });
  expect(screen.getByText("No phone number")).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change Sana" }));
});

test("without a trip link, the delete dialog says nothing about one", async () => {
  stubContacts([SANA]);
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await waitFor(() => expect(dialog().queryByText("Checking if you have an open trip")).toBeNull());
  expect(screen.getByRole("dialog").textContent).not.toMatch(/link/i);
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("You have no trusted contacts yet")).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Trusted contacts" }));
});

test("with an open trip link, the dialog says that it still works and offers to stop sharing", async () => {
  let trip = TRIP;
  const server = stubContacts([SANA], {
    "GET /api/trips/current": () => trip,
    "POST /api/trips/stop-sharing": () => (trip = { ...TRIP, share_enabled: false }),
  });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  expect(await dialog().findByText("Your trip link still works")).toBeDefined();
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  expect(await dialog().findByText(STOPPED)).toBeDefined();
  expect(dialog().queryByText("Your trip link still works")).toBeNull();
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  expect(server.sent.map(({ request }) => request)).not.toContain("DELETE /api/contacts/c1");
  await user.click(dialog().getByRole("button", { name: "Keep contact" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete Sana" }));
});

test("when sharing cannot be stopped because the trip has ended, the dialog stops talking about the link", async () => {
  const server = stubContacts([SANA], { "GET /api/trips/current": () => TRIP });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  const stop = await dialog().findByRole("button", { name: "Stop sharing my trip" });
  server.answers["GET /api/trips/current"] = () => null;
  server.answers["POST /api/trips/stop-sharing"] = () => failure(404, "not_found", "You have no open trip.");
  await user.click(stop);
  expect(await dialog().findByText(STOPPED)).toBeDefined();
  expect(dialog().queryByText("Your trip link still works")).toBeNull();
});

test("when sharing did stop but the reply was lost, the dialog says that it is stopped", async () => {
  let trip = TRIP;
  const { user } = await openSharedTrip({
    "GET /api/trips/current": () => trip,
    "POST /api/trips/stop-sharing": () => {
      trip = { ...TRIP, share_enabled: false };
      throw new TypeError("Failed to fetch");
    },
  });
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  await waitFor(() => expect(document.activeElement!.textContent).toBe(STOPPED));
  expect(screen.getByRole("dialog").textContent).not.toMatch(/We could not reach SheRoute|still work/);
});

test("when sharing did not stop, the dialog says so and she can try again", async () => {
  const { user, server } = await openSharedTrip({
    "POST /api/trips/stop-sharing": () => failure(429, "rate_limited", "Please wait a little."),
  });
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  await waitFor(() =>
    expect(document.activeElement!.textContent).toBe("Sharing did not stop. Please wait a little."),
  );
  expect(dialog().getByText("Your trip link still works")).toBeDefined();
  server.answers["POST /api/trips/stop-sharing"] = () => ({ ...TRIP, share_enabled: false });
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  expect(await dialog().findByText(STOPPED)).toBeDefined();
});

/** Stopping fails, and the new check of the trip waits for the returned function. */
async function failToStop() {
  const app = await openSharedTrip({
    "POST /api/trips/stop-sharing": () => failure(429, "rate_limited", "Please wait a little."),
  });
  let answer!: (reply: unknown) => void;
  const late = new Promise((resolve) => (answer = resolve));
  app.server.answers["GET /api/trips/current"] = () => late;
  await app.user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  await waitFor(() =>
    expect(document.activeElement!.textContent).toBe("Sharing may not have stopped. Please wait a little."),
  );
  expect(dialog().getByText("Your trip link may still work")).toBeDefined();
  return { ...app, check: (reply: unknown) => act(async () => answer(reply)) };
}

test("the new check changes the sentence to what is known, and it is read out without taking the focus", async () => {
  const { check } = await failToStop();
  const sentence = within(document.activeElement as HTMLElement).getByRole("status");
  expect(sentence.textContent).toBe("Sharing may not have stopped.");
  const keep = dialog().getByRole("button", { name: "Keep contact" });
  keep.focus(); // she does not have to wait for the check
  await check(TRIP);
  await waitFor(() => expect(sentence.textContent).toBe("Sharing did not stop."));
  expect(dialog().getAllByRole("status")).toContain(sentence); // the same element, or it would not be read out
  expect(document.activeElement).toBe(keep);
  expect(dialog().getByText("Your trip link still works")).toBeDefined();
});

/** Every text in `element` that changes from now on. */
function watch(element: Element) {
  const changes: MutationRecord[] = [];
  const observer = new MutationObserver((records) => void changes.push(...records));
  observer.observe(element, { childList: true, characterData: true, subtree: true });
  return changes;
}

test("when the new check fails too, the sentence stays, and it is not read out again", async () => {
  const { check } = await failToStop();
  const message = document.activeElement!;
  const changes = watch(message);
  await check(failure(500, "server_error", "Not now."));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(changes).toEqual([]);
  expect(document.activeElement).toBe(message);
  expect(message.textContent).toBe("Sharing may not have stopped. Please wait a little.");
  expect(dialog().getByText("Your trip link may still work")).toBeDefined();
});

test("when a second try works, the answer to the check before does not bring the link back", async () => {
  const { user, server, check } = await failToStop();
  server.answers["POST /api/trips/stop-sharing"] = () => ({ ...TRIP, share_enabled: false });
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  expect(await dialog().findByText(STOPPED)).toBeDefined();
  await check(TRIP);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(dialog().getByText(STOPPED)).toBeDefined();
  expect(dialog().queryByText(/Your trip link/)).toBeNull();
});

/** She presses again while the check still runs, and that second request waits for the returned function. */
async function stopTwice() {
  const app = await failToStop();
  let answer!: (reply: unknown) => void;
  const late = new Promise((resolve) => (answer = resolve));
  app.server.answers["POST /api/trips/stop-sharing"] = () => late;
  await app.user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  return { ...app, stop: (reply: unknown) => act(async () => answer(reply)) };
}

test("while a second try runs, the dialog does not say that the link still works", async () => {
  await stopTwice(); // the first one can have worked, and only its reply was lost
  expect(dialog().queryByText("Your trip link still works")).toBeNull();
  expect(dialog().getByText("Your trip link may still work")).toBeDefined();
});

test("while a second try runs, the dialog shows why it is locked, also when the check finds no link", async () => {
  const { check, stop } = await stopTwice();
  await check({ ...TRIP, share_enabled: false });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(dialog().getByRole("button", { name: "Stopping…" })).toBeDefined();
  expect(dialog().queryByText("Your trip link still works")).toBeNull();
  await stop({ ...TRIP, share_enabled: false });
  expect(await dialog().findByText(STOPPED)).toBeDefined();
});

test("coming back to the tab after a failed stop does not read the sentence out again", async () => {
  const { check, server } = await failToStop();
  await check(TRIP);
  await waitFor(() => expect(document.activeElement!.textContent).toBe("Sharing did not stop. Please wait a little."));
  const changes = watch(screen.getByRole("dialog"));
  let answer!: (reply: unknown) => void;
  const late = new Promise((resolve) => (answer = resolve));
  server.answers["GET /api/trips/current"] = () => late;
  const asked = server.sent.length;
  await comeBackToTheTab();
  await waitFor(() => expect(server.sent.length).toBeGreaterThan(asked));
  await act(async () => answer(TRIP));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(changes).toEqual([]);
});

test("a check that finds out later that the link is gone still changes the dialog", async () => {
  const { check, server } = await failToStop();
  await check(TRIP);
  await waitFor(() => expect(document.activeElement!.textContent).toBe("Sharing did not stop. Please wait a little."));
  server.answers["GET /api/trips/current"] = () => ({ ...TRIP, share_enabled: false }); // stopped on another device
  await comeBackToTheTab();
  expect(await dialog().findByText(STOPPED)).toBeDefined();
});

test("when the new check of the trip fails too, the dialog keeps the button to stop sharing", async () => {
  const { user, server } = await openSharedTrip();
  delete server.answers["GET /api/trips/current"]; // and stopping has no answer either, as with no network
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  await waitFor(() => expect(document.activeElement!.textContent).toContain("Sharing may not have stopped."));
  expect(document.activeElement!.textContent).toContain("We could not reach SheRoute.");
  expect(dialog().getByText("Your trip link may still work")).toBeDefined();
  expect(dialog().getByRole("button", { name: "Stop sharing my trip" })).toBeDefined();
  expect(dialog().queryByText(STOPPED)).toBeNull();
});

test("when the first check fails, a link that was there before can still be stopped", async () => {
  const { user, server } = await openSharedTrip();
  await user.click(dialog().getByRole("button", { name: "Keep contact" }));
  delete server.answers["GET /api/trips/current"];
  await user.click(screen.getByRole("button", { name: "Delete Sana" }));
  expect(await dialog().findByText("Your trip link may still work")).toBeDefined();
  expect(dialog().getByRole("button", { name: "Stop sharing my trip" })).toBeDefined();
});

test("a failed stop is shown also after a failed deletion", async () => {
  const { user } = await openSharedTrip({
    "DELETE /api/contacts/c1": () => failure(429, "rate_limited", "Not deleted yet."),
    "POST /api/trips/stop-sharing": () => failure(429, "rate_limited", "Please wait a little."),
  });
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await waitFor(() => expect(document.activeElement!.textContent).toContain("Not deleted yet."));
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  await waitFor(() => expect(document.activeElement!.textContent).toContain("Sharing did not stop."));
  expect(dialog().queryByText(/Not deleted yet/)).toBeNull();
});

test("sharing cannot be stopped while the deletion runs, because the dialog would close before the answer", async () => {
  const { user, server } = await openSharedTrip({ "DELETE /api/contacts/c1": () => new Promise(() => {}) });
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await user.click(dialog().getByRole("button", { name: "Stop sharing my trip" }));
  expect(dialog().getByRole("status").textContent).toBe("Deleting…");
  const stop = dialog().getByRole<HTMLButtonElement>("button", { name: "Stop sharing my trip" });
  expect([stop.disabled, stop.getAttribute("aria-busy")]).toEqual([true, null]); // it does not look as if it stops
  expect(server.sent.map(({ request }) => request)).not.toContain("POST /api/trips/stop-sharing");
});

test("a contact that was deleted although the reply was lost leaves the list", async () => {
  const server = stubContacts([SANA]);
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await waitFor(() => expect(dialog().queryByText("Checking if you have an open trip")).toBeNull());
  server.answers["DELETE /api/contacts/c1"] = () => {
    server.answers["GET /api/contacts"] = () => [];
    throw new TypeError("Failed to fetch");
  };
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await waitFor(() => expect(document.activeElement!.textContent).toContain("The contact may already be deleted."));
  await waitFor(() => expect(screen.queryByText("Sana", { selector: "p" })).toBeNull());
  await user.click(dialog().getByRole("button", { name: "Keep contact" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Trusted contacts" }));
});

test("a contact that is already deleted elsewhere counts as deleted", async () => {
  const server = stubContacts([SANA]);
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await waitFor(() => expect(dialog().queryByText("Checking if you have an open trip")).toBeNull());
  server.answers["GET /api/contacts"] = () => [];
  server.answers["DELETE /api/contacts/c1"] = () => failure(404, "not_found", "This contact does not exist.");
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  expect(await screen.findByText("The contact is deleted.")).toBeDefined();
  expect(screen.queryByText("Sana", { selector: "p" })).toBeNull();
});

test("the contact cannot be deleted before the dialog knows about the trip link", async () => {
  let arrive!: (trip: typeof TRIP) => void;
  const late = new Promise((resolve) => (arrive = resolve));
  const server = stubContacts([SANA], { "GET /api/trips/current": () => late });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await act(async () => arrive(TRIP));
  expect(await dialog().findByText("Your trip link still works")).toBeDefined();
  expect(server.sent.map(({ request }) => request)).not.toContain("DELETE /api/contacts/c1");
});

test("an open trip with a simulated alert for this contact goes on without it", async () => {
  const trip = { ...TRIP, share_enabled: false, notify_contact: true, contact_id: "c1" };
  stubContacts([SANA], { "GET /api/trips/current": () => trip });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  expect(await dialog().findByText("If you delete this contact, your open trip goes on without its simulated alert.")).toBeDefined();
  expect(dialog().queryByText("Your trip link still works")).toBeNull();
});

test("when the trip cannot be checked, the dialog does not pretend that there is no link", async () => {
  stubContacts([SANA], { "GET /api/trips/current": () => failure(500, "server_error", "Not now.") });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  expect(
    await dialog().findByText("We could not check if you have an open trip link. Deleting a contact does not stop it."),
  ).toBeDefined();
});

test("contacts that did not load can be tried again", async () => {
  const server = stubContacts([SANA], { "GET /api/contacts": () => failure(500, "server_error", "Not now.") });
  const { user } = renderApp("/app/settings");
  await screen.findByText("Your contacts did not load");
  server.answers["GET /api/contacts"] = () => [SANA];
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Sana", { selector: "p" })).toBeDefined();
});

// Typed text is not lost

test("one failed check of the account leaves the form and the typed text on the screen", async () => {
  const server = stubContacts([]);
  const { user } = await openForm();
  await user.type(name(), "Sana");
  await user.type(phone(), "0770");
  server.offline = true;
  await comeBackToTheTab();
  await screen.findByText("We could not check your account");
  expect([name().value, phone().value]).toEqual(["Sana", "0770"]);
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);

  await user.type(phone(), "0 900123");
  await user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.sent).toContainEqual({ request: "POST /api/contacts", body: { name: "Sana", phone: "07700 900123", email: null } });
});

/** The session ends elsewhere, and saving the contact shows it. */
async function loseTheSession() {
  const server = stubContacts([], { "POST /api/contacts": signInRequired });
  const app = await openForm();
  await app.user.type(name(), "Sana");
  await app.user.type(phone(), "07700 900123");
  server.account = null;
  await app.user.click(dialog().getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(document.activeElement?.textContent).toBe("You are signed out on this device"));
  return { server, ...app };
}

async function signIn({ server, user }: Awaited<ReturnType<typeof loseTheSession>>, account: typeof ACCOUNT) {
  server.answers["POST /api/auth/login"] = () => (server.account = account);
  await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Sign in" }));
  await user.type(await screen.findByLabelText("Email address"), account.email);
  await user.type(screen.getByLabelText("Password"), "made-up password{Enter}");
  await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" });
}

test("an ended session hides the form, and signing in again brings the typed text back", async () => {
  const app = await loseTheSession();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/The contact that you were typing was not saved/)).toBeDefined();
  expect(document.body.textContent).not.toContain("Sana");

  await signIn(app, ACCOUNT);
  await screen.findByRole("dialog", { name: "Add a contact" });
  expect([name().value, phone().value]).toEqual(["Sana", "07700 900123"]);

  await app.user.keyboard("{Escape}"); // no button has opened this dialog
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Trusted contacts" }));
});

test("another person who signs in does not get the typed text", async () => {
  const app = await loseTheSession();
  await signIn(app, { ...ACCOUNT, id: "account-2", email: "zara@example.com", display_name: "Zara" });
  await screen.findByRole("button", { name: "Add a contact" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain("Sana");
});

test("a form that she closes is forgotten", async () => {
  stubContacts([]);
  const { user } = await openForm();
  await user.type(name(), "Sana");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add a contact" }));
  expect(name().value).toBe("");
});
