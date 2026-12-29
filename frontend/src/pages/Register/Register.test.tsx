import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { failure, stubServer, stubTimeLimits } from "../../test-server";
import { ACCOUNT, describedBy, renderApp } from "../../test-utils";

// Stand-ins, so that these tests stay the same while the other pages are built.
vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));
vi.mock("../SafetyCheckIn", () => ({ default: () => <h1>Your trip</h1> }));

const name = () => screen.findByLabelText<HTMLInputElement>("Name");
const email = () => screen.getByLabelText<HTMLInputElement>("Email address");
const password = () => screen.getByLabelText<HTMLInputElement>("Password");
const submit = () => screen.getByRole("button", { name: "Create account" });

test("before the form, the page says what works without an account and what this version cannot do", async () => {
  stubServer(null);
  renderApp("/register");
  await name();
  const main = screen.getByRole("main");
  const before = main.textContent!.slice(0, main.textContent!.indexOf("Email address"));
  expect(before).toMatch(/without an account/);
  for (const needsOne of ["Safety Check-in", "trusted contacts", "route history"]) expect(before).toContain(needsOne);
  expect(before).toContain(
    "SheRoute sends no email to you, so it does not confirm your address, and a forgotten password cannot be reset in this version.",
  );
  expect(within(main).getByRole("link", { name: "Go on without an account" }).getAttribute("href")).toBe("/app");
  expect(within(main).getByRole("link", { name: /What SheRoute stores/ }).getAttribute("href")).toBe(
    "/app/settings#privacy",
  );
});

test("a password manager can save the new account", async () => {
  stubServer(null);
  renderApp("/register");
  await name();
  expect(email().autocomplete).toBe("email");
  expect(password().autocomplete).toBe("new-password");
  expect(screen.getByRole("button", { name: "Show password" })).toBeDefined();
});

test("each error belongs to its field, and the first one gets the focus", async () => {
  const server = stubServer(null);
  const { user } = renderApp("/register");
  await user.type(await name(), "  ");
  await user.type(email(), "amina@example");
  await user.type(password(), "123456789");
  await user.click(submit());
  expect(describedBy(await name())).toContain("Type a name.");
  expect(describedBy(email())).toContain("Type your email address, for example name@example.com.");
  expect(describedBy(password())).toContain("Use 10 characters or more. This has 9.");
  expect(document.activeElement).toBe(await name());
  expect(server.sent).toEqual([]);
});

test.each([
  ["1234567890", true],
  ["          ", true], // no rule except the length
  ["پاسورڈ پاسورڈ", true],
  ["😀".repeat(10), true],
  ["😀".repeat(9), false], // the server counts each of them once
  ["x".repeat(128), true],
  ["x".repeat(129), false],
])("the password %s is accepted: %s", async (typed, accepted) => {
  const server = stubServer(null, { "POST /api/auth/register": () => failure(500, "server_error", "Not now.") });
  const { user } = renderApp("/register");
  await user.type(await name(), "Amina");
  await user.type(email(), "amina@example.com");
  await user.click(password());
  await user.paste(typed);
  await user.click(submit());
  if (accepted) await screen.findByText(/Not now\./);
  else expect(describedBy(password())).toMatch(/Use 10 characters or more|Use 128 characters or fewer/);
  expect(server.sent).toHaveLength(accepted ? 1 : 0);
});

test("when the server refuses, its text is shown and what she typed stays", async () => {
  const message =
    "We could not create an account with these details. If you already have an account, please sign in.";
  stubServer(null, { "POST /api/auth/register": () => failure(409, "invalid_input", message) });
  const { user } = renderApp("/register");
  await user.type(await name(), "Amina");
  await user.type(email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe(message));
  expect((await name()).value).toBe("Amina");
  expect(email().value).toBe("amina@example.com");
});

test("without a reply, the page says that the account may already be there", async () => {
  const limits = stubTimeLimits();
  stubServer(null, { "POST /api/auth/register": () => new Promise(() => {}) });
  const { user } = renderApp("/register");
  await user.type(await name(), "Amina");
  await user.type(email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await act(async () => limits.runOut());
  await waitFor(() =>
    expect(document.activeElement?.textContent).toContain("Your account may already be created. Try to sign in first."),
  );
});

test("when the account was created although the reply got lost, she is signed in and goes on", async () => {
  const server = stubServer(null, {
    "POST /api/auth/register": () => {
      server.account = ACCOUNT;
      throw new TypeError("Failed to fetch");
    },
  });
  const { user, router } = renderApp("/app/help");
  await act(() => router.navigate("/register", { state: { from: "/app/check-in" } }));
  await user.type(await name(), "Amina");
  await user.type(email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/check-in"));
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
});

test("a new account is signed in and goes back to the page she came from", async () => {
  const server = stubServer(null, { "POST /api/auth/register": () => Response.json(ACCOUNT, { status: 201 }) });
  const { user, router } = renderApp("/app/help");
  await act(() => router.navigate("/register", { state: { from: "/app/check-in" } }));
  await user.type(await name(), "Amina");
  await user.type(email(), "amina@example.com");
  await user.type(password(), "made-up password");
  await user.click(submit());
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/check-in"));
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
  expect(server.sent).toEqual([
    {
      request: "POST /api/auth/register",
      body: { display_name: "Amina", email: "amina@example.com", password: "made-up password" },
    },
  ]);
});

test("the link to signing in passes on the page she came from", async () => {
  stubServer(null);
  const { user, router } = renderApp("/app/help");
  await act(() => router.navigate("/register", { state: { from: "/app/check-in" } }));
  await user.click(await screen.findByRole("link", { name: "Sign in instead" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(router.state.location.state).toEqual({ from: "/app/check-in" });
});
