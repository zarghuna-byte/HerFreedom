import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { failure, stubServer, stubTimeLimits } from "../../test-server";
import { ACCOUNT, describedBy, renderApp } from "../../test-utils";

// Stand-ins, so that these tests stay the same while the other pages are built.
vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));
vi.mock("../CommandCenter", () => ({ default: () => <h1>Start here</h1> }));
vi.mock("../SafeRoute", () => ({ default: () => <h1>Plan a journey</h1> }));
vi.mock("../SafetyMap", () => ({ default: () => <h1>Look at the map</h1> }));

const WRONG = "The email or password is not right. Please check both and try again.";
const email = () => screen.findByLabelText<HTMLInputElement>("Email address");
const password = () => screen.getByLabelText<HTMLInputElement>("Password");
const submit = () => within(screen.getByRole("main")).getByRole("button", { name: "Sign in" });

async function openSignIn(from?: unknown) {
  const app = renderApp("/app/help");
  await act(() => app.router.navigate("/sign-in", { state: { from } }));
  return app;
}

test("a password manager can fill in the form", async () => {
  stubServer(null);
  renderApp("/sign-in");
  expect((await email()).autocomplete).toBe("username");
  expect((await email()).type).toBe("email");
  expect(password().autocomplete).toBe("current-password");
  expect(password().type).toBe("password");
});

test("the password can be shown, hidden and pasted", async () => {
  stubServer(null);
  const { user } = renderApp("/sign-in");
  await email();
  await user.click(password());
  await user.paste("made-up password");
  expect(password().value).toBe("made-up password");
  await user.click(screen.getByRole("button", { name: "Show password" }));
  expect(password().type).toBe("text");
  await user.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password().type).toBe("password");
});

test("sending the form hides a password that was shown", async () => {
  stubServer(null, { "POST /api/auth/login": () => new Promise(() => {}) });
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password");
  await user.click(screen.getByRole("button", { name: "Show password" }));
  await user.type(password(), "{Enter}");
  expect(password().type).toBe("password");
  expect(password().value).toBe("made-up password");
});

test("an empty form is not sent, and each error belongs to its field", async () => {
  const server = stubServer(null);
  const { user } = renderApp("/sign-in");
  await email();
  await user.click(submit());
  expect(describedBy(await email())).toContain("Type your email address, for example name@example.com.");
  expect(describedBy(password())).toContain("Type your password.");
  expect((await email()).getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(await email());
  expect(server.sent).toEqual([]);

  await user.type(await email(), "amina@example.com");
  expect((await email()).getAttribute("aria-invalid")).toBeNull();
  await user.click(submit());
  expect(document.activeElement).toBe(password());
});

test("after a wrong password the email stays, and the focus goes to the server's message", async () => {
  const server = stubServer(null, { "POST /api/auth/login": () => failure(401, "sign_in_required", WRONG) });
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "wrong{Enter}");
  const message = await screen.findByText(WRONG);
  await waitFor(() => expect(document.activeElement?.contains(message)).toBe(true));
  expect((await email()).value).toBe("amina@example.com");
  expect(password().value).toBe("");
  expect(password().getAttribute("aria-invalid")).toBeNull(); // it is empty because we cleared it
  expect(server.sent).toEqual([
    { request: "POST /api/auth/login", body: { email: "amina@example.com", password: "wrong" } },
  ]);
});

test("a second wrong password gets the focus again", async () => {
  stubServer(null, { "POST /api/auth/login": () => failure(401, "sign_in_required", WRONG) });
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "wrong{Enter}");
  await screen.findByText(WRONG);
  await user.type(password(), "wrong again{Enter}");
  await waitFor(() => expect(document.activeElement?.textContent).toContain(WRONG));
});

test("after too many tries she reads what the server says", async () => {
  const message = "Too many tries in a short time. Please wait a little and try again.";
  stubServer(null, { "POST /api/auth/login": () => failure(429, "rate_limited", message) });
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await waitFor(() => expect(document.activeElement?.textContent).toContain(message));
  expect(password().value).toBe("made-up password");
});

test("with no network nothing that she typed is lost", async () => {
  stubServer(null);
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await screen.findByText(/We could not reach SheRoute/);
  expect((await email()).value).toBe("amina@example.com");
  expect(password().value).toBe("made-up password");
});

test.each([
  ["the reply got lost", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["the server had a fault after it", () => failure(500, "server_error", "Something broke.")],
])("when signing in has worked although %s, she is signed in and goes on", async (_, reply) => {
  const server = stubServer(null, {
    "POST /api/auth/login": () => {
      server.account = ACCOUNT;
      return reply();
    },
  });
  const { user, router } = await openSignIn("/app/route?to=1");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
});

test("when she is signed in but no answer arrives, what she typed stays, and the next page shows her name", async () => {
  const server = stubServer(null);
  const { user, router } = await openSignIn();
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password");
  server.offline = true;
  await user.type(password(), "{Enter}");
  await screen.findByText(/We could not reach SheRoute/);
  await act(() => new Promise((resolve) => setTimeout(resolve, 30))); // the check gets no answer either
  expect(password().value).toBe("made-up password");
  server.account = ACCOUNT;
  server.offline = false;
  await act(() => router.navigate("/app/help"));
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
});

test("without a reply, signing in ends after a time", async () => {
  const limits = stubTimeLimits();
  stubServer(null, { "POST /api/auth/login": () => new Promise(() => {}) });
  const { user } = renderApp("/sign-in");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password{Enter}");
  await act(async () => limits.runOut());
  expect(await screen.findByText(/We could not reach SheRoute/)).toBeDefined();
});

test("signing in goes back to the page she came from, and Back does not open the form again", async () => {
  const server = stubServer(null, {
    "POST /api/auth/login": () => {
      server.account = ACCOUNT;
      return ACCOUNT;
    },
  });
  const { user, router } = await openSignIn("/app/route?to=1");
  await user.type(await email(), "amina@example.com");
  await user.type(password(), "made-up password");
  await user.click(submit());
  await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe("/app/route?to=1"));
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
  await act(() => router.navigate(-1));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/help"));
});

test.each(["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/sign-in", undefined])(
  "signing in with %s as the page before goes to the app",
  async (from) => {
    stubServer(null, { "POST /api/auth/login": () => ACCOUNT });
    const { user, router } = await openSignIn(from);
    await user.type(await email(), "amina@example.com");
    await user.type(password(), "made-up password{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/app"));
  },
);

test.each(["/sign-in", "/register"])("a signed-in user who opens %s is sent on", async (path) => {
  stubServer(ACCOUNT);
  const { router } = renderApp("/app/help");
  await screen.findByRole("link", { name: "Signed in as Amina" });
  await act(() => router.navigate(path, { state: { from: "/app/map" } }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/map"));
});

test("the link to registering passes on the page she came from", async () => {
  stubServer(null);
  const { user, router } = await openSignIn("/app/check-in");
  await user.click(await screen.findByRole("link", { name: "Create an account" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/register"));
  expect(router.state.location.state).toEqual({ from: "/app/check-in" });
});
