import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { failure, signInRequired, stubServer, stubTimeLimits } from "../../test-server";
import { createQueryClient } from "../../services/query-client";
import { ACCOUNT, comeBackToTheTab, describedBy, renderApp } from "../../test-utils";

// Stand-ins, so that these tests stay the same while the other pages are built.
vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));
vi.mock("../CommandCenter", () => ({ default: () => <h1>Start here</h1> }));

vi.mock("../../services/query-client", { spy: true }); // it works as usual, and a test can look inside

const main = () => within(screen.getByRole("main"));
const privacyHeading = () => screen.findByRole("heading", { level: 2, name: "What SheRoute stores" });
const focused = () => document.activeElement!.textContent;

/** The contacts and the trip are only there because the page asks for them. */
const EMPTY = { "GET /api/contacts": () => [], "GET /api/trips/current": () => null };

// Guests, and an account that could not be checked

test("a guest can read the privacy section, and is asked to sign in for the rest", async () => {
  const server = stubServer(null);
  const { user, router } = renderApp("/app/settings");
  expect(await privacyHeading()).toBeDefined();
  const signIn = await main().findByRole("link", { name: "Sign in" });
  expect(main().getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe("/register");
  expect(main().queryByRole("button")).toBeNull();
  expect(server.sent).toEqual([]);
  await user.click(signIn);
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(router.state.location.state).toEqual({ from: "/app/settings" });
});

test("when the account cannot be checked, the page says that and never that she is signed out", async () => {
  const server = stubServer(ACCOUNT, EMPTY);
  server.offline = true;
  const { user } = renderApp("/app/settings");
  const alert = await main().findByRole("alert");
  expect(alert.textContent).toContain("We could not check your account");
  expect(alert.textContent).toContain("This does not mean that you are signed out.");
  expect(main().queryByRole("link", { name: "Sign in" })).toBeNull();
  expect(await privacyHeading()).toBeDefined();

  server.offline = false;
  await user.click(main().getByRole("button", { name: "Try again" }));
  expect(await main().findByText("amina@example.com")).toBeDefined();
  expect(main().queryByRole("alert")).toBeNull();
});

test("one failed check leaves her settings on the screen, but clears a typed password", async () => {
  const server = stubServer(ACCOUNT, EMPTY);
  const { user } = renderApp("/app/settings");
  await user.type(await screen.findByLabelText("Current password"), "made-up password");
  server.offline = true;
  await comeBackToTheTab();
  expect((await main().findByRole("alert")).textContent).toContain("We could not check your account");
  expect(main().getByText("amina@example.com")).toBeDefined();
  expect(screen.getByLabelText<HTMLInputElement>("Current password").value).toBe("");
});

test("a guest whose check fails later does not get the settings of the account before", async () => {
  const server = stubServer(ACCOUNT, { ...EMPTY, "POST /api/auth/logout": () => void (server.account = null) });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await main().findByRole("link", { name: "Sign in" });
  server.offline = true;
  await comeBackToTheTab();
  await main().findByRole("alert");
  expect(screen.queryByText("amina@example.com")).toBeNull();
});

// The account and signing out

test("the account shows the name and the email address", async () => {
  stubServer(ACCOUNT, EMPTY);
  renderApp("/app/settings");
  expect(await main().findByText("Amina")).toBeDefined();
  expect(main().getByText("amina@example.com")).toBeDefined();
});

test("signing out ends the session and takes everything personal off the page", async () => {
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => [{ id: "c1", name: "Sana", phone: null }],
    "POST /api/auth/logout": () => void (server.account = null),
  });
  const { user } = renderApp("/app/settings");
  await screen.findByText("Sana", { selector: "p" });
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(focused()).toBe("You are signed out on this device"));
  expect(server.sent.map(({ request }) => request)).toContain("POST /api/auth/logout");
  for (const personal of ["Amina", "amina@example.com", "Sana"]) expect(screen.queryByText(personal)).toBeNull();
});

test("when signing out fails, she is told that she may still be signed in", async () => {
  stubServer(ACCOUNT, EMPTY);
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(focused()).toContain("You may still be signed in, or you may already be signed out."));
  expect(focused()).toContain("We could not reach SheRoute.");
  expect(main().getByText("amina@example.com")).toBeDefined();
});

test("when the server refuses to sign her out, nothing says that she may be signed out", async () => {
  stubServer(ACCOUNT, { ...EMPTY, "POST /api/auth/logout": () => failure(429, "rate_limited", "Please wait.") });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(focused()).toBe("You may still be signed in. Please wait."));
});

test.each([
  ["Sign out", "POST /api/auth/logout", "you may already be signed out"],
  ["Download my data", "GET /api/account/export", "We could not reach SheRoute."],
])("%s does not keep her waiting without an end", async (name, request, words) => {
  const limits = stubTimeLimits();
  stubServer(ACCOUNT, { ...EMPTY, [request]: () => new Promise(() => {}) });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name }));
  await act(async () => limits.runOut());
  await waitFor(() => expect(focused()).toContain(words));
});

// The password

test("changing the password signs out the other devices and keeps this one", async () => {
  const server = stubServer(ACCOUNT, { ...EMPTY, "POST /api/account/password": () => undefined });
  const { user } = renderApp("/app/settings");
  const current = await screen.findByLabelText<HTMLInputElement>("Current password");
  const next = screen.getByLabelText<HTMLInputElement>("New password");
  expect([current.autocomplete, next.autocomplete]).toEqual(["current-password", "new-password"]);
  expect(main().getByText(/This signs out every other device\./)).toBeDefined();
  await user.type(current, "made-up password");
  await user.type(next, "another made-up one");
  await user.click(screen.getByRole("button", { name: "Change password" }));
  await screen.findByText("Your password is changed. Every other device is signed out.");
  expect([current.value, next.value]).toEqual(["", ""]);
  expect(current.getAttribute("aria-invalid")).toBeNull();
  expect(server.sent).toContainEqual({
    request: "POST /api/account/password",
    body: { current_password: "made-up password", new_password: "another made-up one" },
  });
  expect(main().getByText("amina@example.com")).toBeDefined();
});

test("a wrong current password belongs to its field, and the new one is not lost", async () => {
  const message = "The current password is not right. Your password was not changed.";
  const answer = () => failure(403, "not_allowed", message);
  const server = stubServer(ACCOUNT, { ...EMPTY, "POST /api/account/password": answer });
  const { user } = renderApp("/app/settings");
  const current = await screen.findByLabelText<HTMLInputElement>("Current password");
  const next = screen.getByLabelText<HTMLInputElement>("New password");
  const change = screen.getByRole("button", { name: "Change password" });

  await user.type(next, "too short");
  await user.click(change);
  expect(describedBy(current)).toContain("Type your current password.");
  expect(describedBy(next)).toContain("Use 10 characters or more. This has 9.");
  expect(document.activeElement).toBe(current);
  expect(server.sent.map(({ request }) => request)).not.toContain("POST /api/account/password");

  await user.type(current, "wrong");
  await user.type(next, " no more");
  await user.click(change);
  await waitFor(() => expect(describedBy(current)).toContain(message));
  expect(document.activeElement).toBe(current);
  expect([current.value, next.value]).toEqual(["", "too short no more"]);
});

test.each([
  ["a lost connection", () => { throw new TypeError("Failed to fetch"); }, true],
  ["a fault of the server", () => failure(500, "server_error", "Not now."), true],
  ["too many tries", () => failure(429, "rate_limited", "Please wait a little."), false],
])("after %s the passwords are gone, and the page says if the change may have happened", async (_, answer, unclear) => {
  stubServer(ACCOUNT, { ...EMPTY, "POST /api/account/password": answer });
  const { user } = renderApp("/app/settings");
  const current = await screen.findByLabelText<HTMLInputElement>("Current password");
  const next = screen.getByLabelText<HTMLInputElement>("New password");
  await user.type(current, "made-up password");
  await user.type(next, "another made-up one{Enter}");
  await waitFor(() => expect(focused()).toMatch(/We could not reach SheRoute|Not now|Please wait/));
  expect([current.value, next.value]).toEqual(["", ""]);
  const words = "Your password may already be changed. If you are signed out, try the new one first.";
  expect(focused()!.includes(words)).toBe(unclear);
});

test("a change of the password that gets no reply does not keep her waiting without an end", async () => {
  const limits = stubTimeLimits();
  stubServer(ACCOUNT, { ...EMPTY, "POST /api/account/password": () => new Promise(() => {}) });
  const { user } = renderApp("/app/settings");
  await user.type(await screen.findByLabelText("Current password"), "made-up password");
  await user.type(screen.getByLabelText("New password"), "another made-up one{Enter}");
  await act(async () => limits.runOut());
  await waitFor(() => expect(focused()).toContain("Your password may already be changed."));
});

// Route history

test("route history is off until she turns it on", async () => {
  const server = stubServer(ACCOUNT, {
    ...EMPTY,
    "PATCH /api/account/preferences": ({ route_history }: { route_history: boolean }) =>
      (server.account = { ...ACCOUNT, route_history }),
  });
  const { user } = renderApp("/app/settings");
  const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Keep my recent routes" });
  expect(box.checked).toBe(false);
  await user.click(box);
  await waitFor(() => expect(box.checked).toBe(true));
  expect(server.sent).toContainEqual({ request: "PATCH /api/account/preferences", body: { route_history: true } });
  expect(await screen.findByText("Route history is on.")).toBeDefined();
  expect(server.sent.map(({ request }) => request).filter((request) => request.includes("/routes"))).toEqual([]);
});

test("turning route history off first warns that the saved routes will be deleted", async () => {
  const server = stubServer(
    { ...ACCOUNT, route_history: true },
    {
      ...EMPTY,
      "PATCH /api/account/preferences": ({ route_history }: { route_history: boolean }) =>
        (server.account = { ...ACCOUNT, route_history }),
    },
  );
  const changes = () => server.sent.filter(({ request }) => request.startsWith("PATCH"));
  const { user } = renderApp("/app/settings");
  const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Keep my recent routes" });
  await user.click(box);
  let dialog = screen.getByRole("dialog", { name: "Turn off route history?" });
  expect(dialog.textContent).toContain("Your saved routes will be deleted.");
  await user.click(within(dialog).getByRole("button", { name: "Keep it on" }));
  expect(box.checked).toBe(true);
  expect(changes()).toEqual([]);
  expect(document.activeElement).toBe(box);

  await user.click(box);
  dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Turn off and delete" }));
  await waitFor(() => expect(box.checked).toBe(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(changes()).toEqual([{ request: "PATCH /api/account/preferences", body: { route_history: false } }]);
  expect(await screen.findByText("Route history is off. Your saved routes are deleted.")).toBeDefined();
  expect(document.activeElement).toBe(box);
});

test("when turning route history off fails, the dialog stays and says why", async () => {
  stubServer({ ...ACCOUNT, route_history: true }, EMPTY);
  const { user } = renderApp("/app/settings");
  const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Keep my recent routes" });
  await user.click(box);
  await user.click(screen.getByRole("button", { name: "Turn off and delete" }));
  await waitFor(() => expect(focused()).toContain("We could not reach SheRoute."));
  expect(within(screen.getByRole("dialog")).getByText(/We could not reach SheRoute/)).toBeDefined();
  expect(box.checked).toBe(true);
});

test.each([true, false])("when the reply is lost, the box shows what the server has (on before: %s)", async (before) => {
  const server = stubServer(
    { ...ACCOUNT, route_history: before },
    {
      ...EMPTY,
      "PATCH /api/account/preferences": () => {
        server.account = { ...ACCOUNT, route_history: !before };
        throw new TypeError("Failed to fetch");
      },
    },
  );
  const { user } = renderApp("/app/settings");
  const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Keep my recent routes" });
  expect(box.checked).toBe(before);
  await user.click(box);
  if (before) await user.click(screen.getByRole("button", { name: "Turn off and delete" }));
  await waitFor(() => expect(box.checked).toBe(!before));
  expect(focused()).toMatch(/may already be (deleted|saved)/);
});

test("a change of route history without a network does not clear a password that she has typed", async () => {
  const server = stubServer(ACCOUNT, EMPTY);
  const { user } = renderApp("/app/settings");
  const password = await screen.findByLabelText<HTMLInputElement>("Current password");
  await user.type(password, "made-up password");
  server.offline = true;
  await user.click(screen.getByRole("checkbox", { name: "Keep my recent routes" }));
  await screen.findByText(/The change may already be saved/);
  const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  await aMoment();
  expect(password.value).toBe("made-up password");
  await user.click(screen.getByRole("button", { name: "Delete my account" })); // this also looks who she is
  await aMoment();
  expect(password.value).toBe("made-up password");
});

// A copy of the data

test("the copy of her data is a file with a neutral name that holds the whole reply", async () => {
  const data = { account: ACCOUNT, trips: [], contacts: [{ id: "c1", name: "Sana", phone: null }] };
  stubServer(ACCOUNT, { ...EMPTY, "GET /api/account/export": () => data });
  let file: Blob | undefined;
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: (blob: Blob) => ((file = blob), "blob:made-up"),
    revokeObjectURL: vi.fn(),
  }));
  let saved: { name: string; href: string } | undefined;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved = { name: this.download, href: this.href };
  });
  onTestFinished(() => click.mockRestore());

  const { user } = renderApp("/app/settings");
  const button = await screen.findByRole("button", { name: "Download my data" });
  expect(main().getByText(/Anyone who can open this phone can read it\./).textContent).toContain(
    "The file holds personal data.",
  );
  await user.click(button);
  expect(await screen.findByText(/The file is ready/)).toBeDefined();
  expect(saved).toEqual({ name: "data-export.json", href: "blob:made-up" });
  expect(file!.type).toBe("application/json");
  expect(JSON.parse(await file!.text())).toEqual(data);
});

test("a copy that arrives after she has signed out is not saved", async () => {
  let arrive!: (data: unknown) => void;
  const data = new Promise((resolve) => (arrive = resolve));
  const server = stubServer(ACCOUNT, {
    ...EMPTY,
    "GET /api/account/export": () => data,
    "POST /api/auth/logout": () => void (server.account = null),
  });
  const createObjectURL = vi.fn(() => "blob:made-up");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Download my data" }));
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByText("You are signed out on this device");
  await act(async () => arrive({ account: ACCOUNT }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(createObjectURL).not.toHaveBeenCalled();
});

test("the copy does not stay in memory after she has left the page", async () => {
  stubServer(ACCOUNT, { ...EMPTY, "GET /api/account/export": () => ({ account: ACCOUNT }) });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:made-up", revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  onTestFinished(() => click.mockRestore());
  const { user, router } = renderApp("/app/settings");
  const client = vi.mocked(createQueryClient).mock.results.at(-1)!.value;
  await user.click(await screen.findByRole("button", { name: "Download my data" }));
  await screen.findByText(/The file is ready/);
  expect(client.getMutationCache().getAll()).toHaveLength(1);
  await act(() => router.navigate("/app/help"));
  await screen.findByRole("heading", { name: "Find help" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(client.getMutationCache().getAll()).toEqual([]);
});

// Deleting the account

async function openDeleteDialog() {
  const app = renderApp("/app/settings");
  await app.user.click(await screen.findByRole("button", { name: "Delete my account" }));
  return { ...app, dialog: within(screen.getByRole("dialog", { name: "Delete your account?" })) };
}

test("deleting the account asks first, and names what goes and what stays", async () => {
  const server = stubServer(ACCOUNT, EMPTY);
  const { user, dialog } = await openDeleteDialog();
  const text = screen.getByRole("dialog").textContent!;
  for (const deleted of ["email address", "password", "trusted contacts", "trips", "saved routes"]) {
    expect(text).toContain(deleted);
  }
  expect(text).toContain("Community reports are not linked to an account");
  expect(dialog.getByLabelText<HTMLInputElement>("Password").autocomplete).toBe("current-password");

  await user.click(dialog.getByRole("button", { name: "Delete account" }));
  expect(describedBy(dialog.getByLabelText("Password"))).toContain("Type your password.");
  await user.click(dialog.getByRole("button", { name: "Keep my account" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete my account" }));
  expect(server.sent.map(({ request }) => request)).not.toContain("DELETE /api/account");
});

test("a wrong password deletes nothing", async () => {
  const message = "That password is not right. Your account was not deleted.";
  stubServer(ACCOUNT, { ...EMPTY, "DELETE /api/account": () => failure(403, "not_allowed", message) });
  const { user, dialog } = await openDeleteDialog();
  await user.type(dialog.getByLabelText("Password"), "wrong{Enter}");
  await waitFor(() => expect(describedBy(dialog.getByLabelText("Password"))).toContain(message));
  expect(document.activeElement).toBe(dialog.getByLabelText("Password"));
  expect(dialog.getByLabelText<HTMLInputElement>("Password").value).toBe("");
  expect(screen.getByText("amina@example.com")).toBeDefined();
});

test("one failed check of the account clears the password in the dialog", async () => {
  const server = stubServer(ACCOUNT, EMPTY);
  const { user, dialog } = await openDeleteDialog();
  await user.type(dialog.getByLabelText("Password"), "made-up password");
  server.offline = true;
  await comeBackToTheTab();
  await screen.findByText("We could not check your account");
  expect(dialog.getByLabelText<HTMLInputElement>("Password").value).toBe("");
});

test("after a lost reply the password is gone, and the dialog says how she can find out if the account is", async () => {
  const server = stubServer(ACCOUNT, EMPTY); // no answer, as with no network
  const { user, dialog } = await openDeleteDialog();
  await user.type(dialog.getByLabelText("Password"), "made-up password{Enter}");
  await waitFor(() =>
    expect(focused()).toContain(
      "Your account may already be deleted. If you can still sign in, it is not deleted.",
    ),
  );
  expect(dialog.getByLabelText<HTMLInputElement>("Password").value).toBe("");

  server.account = null; // it was deleted
  server.answers["DELETE /api/account"] = signInRequired;
  await user.type(dialog.getByLabelText("Password"), "made-up password{Enter}");
  await screen.findByText("You are signed out on this device");
  expect(main().getByText(/deleting the account signs out all of them/).textContent).toMatch(
    /signed out in another tab or window of this browser/,
  );
});

test("after deleting she is a guest on a page that confirms it", async () => {
  const server = stubServer(ACCOUNT, { ...EMPTY, "DELETE /api/account": () => void (server.account = null) });
  const { user, router, dialog } = await openDeleteDialog();
  await user.type(dialog.getByLabelText("Password"), "made-up password{Enter}");
  const heading = await screen.findByRole("heading", { level: 1, name: "Your account is deleted" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(server.sent).toContainEqual({ request: "DELETE /api/account", body: { password: "made-up password" } });
  expect(screen.queryByText("amina@example.com")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByRole("link", { name: "Sign in" })).toBeDefined();

  await act(() => router.navigate("/app/settings"));
  expect(await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" })).toBeDefined();
});

// An ended session

test("a session that ended elsewhere takes the personal parts away and says so", async () => {
  const server = stubServer(ACCOUNT, { ...EMPTY, "PATCH /api/account/preferences": signInRequired });
  const { user } = renderApp("/app/settings");
  const box = await screen.findByRole("checkbox", { name: "Keep my recent routes" });
  server.account = null;
  await user.click(box);
  await waitFor(() => expect(focused()).toBe("You are signed out on this device"));
  expect(screen.queryByText("amina@example.com")).toBeNull();
});

test("when someone else signs in in another tab, nothing of the account before stays open", async () => {
  const server = stubServer(ACCOUNT, { ...EMPTY, "GET /api/contacts": () => [{ id: "c1", name: "Sana", phone: null }] });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  server.account = { ...ACCOUNT, id: "account-2", email: "zara@example.com" };
  server.answers["GET /api/contacts"] = () => [];
  await comeBackToTheTab();
  await screen.findByText("zara@example.com");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain("Sana");
});

test("an answer that comes after signing out does not bring the account back", async () => {
  let arrive!: (account: typeof ACCOUNT) => void;
  const late = new Promise((resolve) => (arrive = resolve));
  const server = stubServer(ACCOUNT, {
    ...EMPTY,
    "PATCH /api/account/preferences": () => late,
    "POST /api/auth/logout": () => void (server.account = null),
  });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("checkbox", { name: "Keep my recent routes" }));
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByText("You are signed out on this device");
  await act(async () => arrive({ ...ACCOUNT, route_history: true }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByText("amina@example.com")).toBeNull();
  expect(main().getByRole("link", { name: "Sign in" })).toBeDefined();
});

// The address /app/settings#privacy

function watchScrolling() {
  const scrolledTo: Element[] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this);
  };
  onTestFinished(() => void (Element.prototype.scrollIntoView = original));
  return scrolledTo;
}

test("opening #privacy directly goes to the privacy section", async () => {
  const scrolledTo = watchScrolling();
  let arrive!: (contacts: unknown[]) => void;
  const contacts = new Promise((resolve) => (arrive = resolve));
  stubServer(ACCOUNT, { ...EMPTY, "GET /api/contacts": () => contacts });
  renderApp("/app/settings#privacy");
  const heading = await privacyHeading();
  const section = document.getElementById("privacy")!;
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(section.contains(heading)).toBe(true);
  expect(scrolledTo).toContain(section);

  await screen.findByText("amina@example.com");
  scrolledTo.length = 0;
  arrive([{ id: "c1", name: "Sana", phone: null }]); // the list pushes the section down
  await waitFor(() => expect(scrolledTo).toEqual([section]));
  expect(document.activeElement).toBe(heading);
});

test("a link from another page, and the one on this page, go there too", async () => {
  watchScrolling();
  stubServer(null);
  const { user, router } = renderApp("/app/help");
  await screen.findByRole("heading", { level: 1 });
  await act(() => router.navigate("/app/settings#privacy"));
  const heading = await privacyHeading();
  await waitFor(() => expect(document.activeElement).toBe(heading));

  await act(() => router.navigate("/app/settings"));
  await user.click(main().getByRole("link", { name: /What SheRoute stores/ }));
  await waitFor(() => expect(document.activeElement).toBe(heading));
});
