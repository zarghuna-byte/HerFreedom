import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { api } from "../../services/api";
import { failure, signInRequired, stubServer } from "../../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp, stubGeolocation } from "../../test-utils";

// What she does in Settings, and what Safety Check-in makes of it. Both pages are the real ones.

vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));
vi.mock("../SafetyMap", () => ({ default: () => <h1>Map</h1> }));

/** 18:05 in Peshawar. She wants to arrive at 18:30. */
const NOW = Date.parse("2026-12-25T13:05:00Z");
const TRIP = {
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 34.002, lon: 71.54 },
  expected_arrival: "2026-12-25T13:30:00Z",
  status: "active",
  share_enabled: true,
  share_location: true,
  notify_contact: false,
  contact_id: "c1",
  demo_notification: null,
  shared_since: "2026-12-25T13:00:00Z",
  last_checkin_at: null,
  last_location: null,
};
type Trip = Omit<typeof TRIP, "shared_since"> & { shared_since: string | null };
const BILAL = { ...ACCOUNT, id: "account-2", email: "bilal@example.com", display_name: "Bilal" };
const ADDRESS = "http://localhost:8010/t/secret-1";
const HERE = { lat: 34.01, lon: 71.55 };
const LATE = "The arrival time of your trip has passed. Open Safety Check-in";

const noReply = () => {
  throw new TypeError("Failed to fetch");
};
const refusal = () => failure(429, "rate_limited", "Please wait a little.");
const FAILURES = [
  ["there is no reply", noReply],
  ["the server refuses", refusal],
] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  localStorage.clear();
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

const main = () => within(screen.getByRole("main"));
const text = () => screen.getByRole("main").textContent!;
const tripHeading = () => screen.findByRole("heading", { name: "Your trip to Saddar" });

/** The app with an open trip that shares her position. Change `server.trip` to change what the server has. */
async function openApp(path: string, options?: Parameters<typeof renderApp>[1]) {
  const server = Object.assign(stubServer(ACCOUNT), { trip: TRIP as Trip | null });
  /** Someone else who is signed in has nothing. */
  const forHer =
    (answer: (body: never) => unknown, nothing: unknown = null) =>
    (body: never) => {
      if (!server.account) return signInRequired();
      return server.account.id === ACCOUNT.id ? answer(body) : nothing;
    };
  const endsSession = () => void (server.account = null);
  server.answers = {
    "GET /api/contacts": forHer(() => [{ id: "c1", name: "Sana", phone: "+923012345678" }], []),
    "GET /api/trips/current": forHer(() => server.trip),
    "POST /api/trips/checkin": forHer(() => server.trip),
    "POST /api/trips/stop-sharing": forHer(() => {
      server.trip = { ...server.trip!, share_enabled: false, share_location: false, shared_since: null };
      return server.trip;
    }),
    "POST /api/trips/share": forHer(({ share_location }: { share_location: boolean }) => {
      server.trip = { ...server.trip!, share_enabled: true, share_location, shared_since: "2026-12-25T13:05:00Z" };
      return { ...server.trip, share_url: ADDRESS };
    }),
    "POST /api/auth/logout": endsSession,
    "DELETE /api/account": endsSession,
  };
  const { router, user, unmount } = renderApp(path, options);
  await screen.findByRole("heading", { level: 1 });
  const go = (to: string) => act(() => router.navigate(to));
  return {
    server,
    user,
    go,
    router,
    unmount,
    press: (name: string) => user.click(main().getByRole("button", { name })),
    /** From the page where she is, to the dialog in Settings and the button in it. */
    async stopInSettings() {
      await go("/app/settings");
      await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
      const dialog = within(screen.getByRole("dialog"));
      await user.click(await dialog.findByRole("button", { name: "Stop sharing my trip" }));
      return dialog;
    },
    positions: () => server.sent.filter(({ body }) => (body as { location?: unknown } | undefined)?.location),
    requests: (request: string) => server.sent.filter((sent) => sent.request === request).length,
  };
}
type App = Awaited<ReturnType<typeof openApp>>;

async function openCheckIn() {
  const app = await openApp("/app/check-in");
  await tripHeading();
  return app;
}

/** The answer to `request` waits for the returned function. */
function hold({ server }: App, request: string) {
  const answer = server.answers[request]!;
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  server.answers[request] = async (body) => {
    await released;
    return answer(body);
  };
  return () => act(async () => release());
}

/** The session ends while she is in Settings. Any request can be the one that finds out. */
async function endSession({ server }: App) {
  server.account = null;
  server.answers["GET /api/trips"] = signInRequired;
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
  await screen.findByText("You are signed out on this device");
}

// "Stop sharing" in the dialog that deletes a contact

test.each(FAILURES.flatMap(([how, answer]) => ["/app/check-in", "/app/settings"].map((path) => ({ how, answer, path }))))(
  "a stop that fails in Settings ($how) also counts in Check-in, after a start at $path",
  async ({ answer, path }) => {
    const browser = stubGeolocation();
    const app = await openApp(path);
    if (path === "/app/check-in") await tripHeading();
    app.server.answers["POST /api/trips/stop-sharing"] = answer;
    const dialog = await app.stopInSettings();
    await dialog.findByText("Sharing did not stop.");
    await app.user.click(dialog.getByRole("button", { name: "Keep contact" }));

    await app.go("/app/check-in");
    await tripHeading();
    expect(main().getByRole("alert").textContent).toBe(
      "You pressed “Stop sharing”, but the link may still work. Press it again.",
    );
    await app.press("I'm OK");
    await waitFor(() => expect(text()).toMatch(/Your check-in is saved\. Nobody else sees this check-in\./));
    expect(app.server.sent).toContainEqual({ request: "POST /api/trips/checkin", body: {} });
    expect(browser.asked).not.toHaveBeenCalled();
    expect(app.positions()).toEqual([]);
    expect(text()).not.toMatch(/also puts your position on the link/);
  },
);

test("the press counts before the request goes out: a position that waits for its turn is not sent", async () => {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  await app.press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(app, "POST /api/trips/checkin");
  await app.press("Add 15 minutes");
  await act(async () => browser.answer(HERE)); // the position is behind "Add 15 minutes"
  app.server.answers["POST /api/trips/stop-sharing"] = () => new Promise(() => {});
  await app.stopInSettings();
  await answered();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(app.requests("POST /api/trips/checkin")).toBe(2);
  expect(app.positions()).toEqual([]);
});

test("the press counts for this trip only", async () => {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  app.server.answers["POST /api/trips/stop-sharing"] = noReply;
  const dialog = await app.stopInSettings();
  await dialog.findByText("Sharing did not stop.");
  await app.user.click(dialog.getByRole("button", { name: "Keep contact" }));
  app.server.trip = { ...TRIP, id: "trip-2" };
  await app.go("/app/check-in");
  await waitFor(() => expect(text()).toMatch(/also puts your position on the link/));
  expect(text()).not.toMatch(/You pressed “Stop sharing”/);
  await app.press("I'm OK");
  expect(browser.asked).toHaveBeenCalledTimes(1);
});

test("a stop that works in Settings is over: a new link can share her position again", async () => {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  const dialog = await app.stopInSettings();
  await dialog.findByText("Sharing is stopped. The link does not work any more.");
  await app.user.click(dialog.getByRole("button", { name: "Keep contact" }));
  app.server.trip = { ...TRIP, shared_since: "2026-12-25T13:04:00Z" }; // made on another device
  await app.go("/app/check-in");
  await waitFor(() => expect(text()).toMatch(/also puts your position on the link/));
  expect(text()).not.toMatch(/You pressed “Stop sharing”/);
  await app.press("I'm OK");
  expect(browser.asked).toHaveBeenCalledTimes(1);
});

test("after a stop that worked in Settings, a guest does not read that the link still works", async () => {
  const app = await openCheckIn();
  const dialog = await app.stopInSettings();
  await dialog.findByText("Sharing is stopped. The link does not work any more.");
  await endSession(app);
  await app.go("/app/check-in");
  await tripHeading();
  expect(text()).toContain("Your trip is still running. Below is what we knew at 18:05");
  expect(text()).not.toMatch(/link (still works|may still work)/);
});

test("a guest reads the newest that this tab knows about the trip, also when Settings was the page that asked", async () => {
  const app = await openCheckIn();
  // On another device she stops sharing and moves her arrival time.
  const off = { share_enabled: false, share_location: false, shared_since: null };
  app.server.trip = { ...TRIP, ...off, expected_arrival: "2026-12-25T14:30:00Z" };
  await app.go("/app/settings");
  await app.user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  const dialog = within(screen.getByRole("dialog"));
  await waitFor(() => expect(dialog.queryByText("Checking if you have an open trip")).toBeNull());
  await app.user.click(dialog.getByRole("button", { name: "Keep contact" }));
  await endSession(app);
  await app.go("/app/check-in");
  await tripHeading();
  expect(text()).toContain("Arrival at 19:30 today");
  expect(text()).not.toMatch(/link still works/);
});

// Signing out and deleting the account

const SIGN_OUT = {
  what: "Sign out",
  request: "POST /api/auth/logout",
  press: async ({ user }: App) => user.click(await screen.findByRole("button", { name: "Sign out" })),
};
const DELETE_ACCOUNT = {
  what: "Delete account",
  request: "DELETE /api/account",
  press: async ({ user }: App) => {
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Password"), "made-up password");
    await user.click(dialog.getByRole("button", { name: "Delete account" }));
  },
};
const LEAVING = [SIGN_OUT, DELETE_ACCOUNT];

const lateLine = () => screen.queryAllByRole("status").find((status) => status.textContent === LATE);
const guestPage = () => main().findByRole("heading", { name: "Sign in to start a trip" });
const signedOutText = () => main().findByRole("heading", { name: "You are signed out on this device" });
const noReplyText = () => screen.findByText(/We could not reach SheRoute/);
const address = () => main().queryByRole<HTMLInputElement>("textbox", { name: "Link to this trip" })?.value;

async function pressInSettings(app: App, { press }: (typeof LEAVING)[number]) {
  await app.go("/app/settings");
  await press(app);
}

/** The server does what she asked, and the reply gets lost. */
const loseReply = ({ server }: App, { request }: (typeof LEAVING)[number]) => {
  server.answers[request] = () => {
    server.account = null;
    return noReply();
  };
};

/** She has seen her trip and the address of its link in Check-in. Now she is in Settings. */
async function startInSettings(options?: Parameters<typeof openApp>[1]) {
  const app = await openApp("/app/check-in", options);
  await tripHeading();
  await app.press("Make a new link");
  await waitFor(() => expect(address()).toBe(ADDRESS));
  await app.go("/app/settings");
  return app;
}

/** 26 minutes later, and she looks at the page again. */
async function arrivalTimePasses() {
  vi.setSystemTime(NOW + 26 * 60_000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
  await waitFor(() => expect(lateLine()).toBeDefined());
}

/** With the form, from a page that asks a guest to sign in. Check-in is the page that comes after it. */
async function signIn({ server, user }: App, account = ACCOUNT) {
  server.answers["POST /api/auth/login"] = () => (server.account = account);
  await user.click(main().getByRole("link", { name: "Sign in" }));
  await user.type(await screen.findByLabelText("Email address"), account.email);
  await user.type(screen.getByLabelText("Password"), "made-up password{Enter}");
  await screen.findByRole("heading", { level: 1, name: "Safety Check-in" });
  await screen.findByRole("link", { name: `Signed in as ${account.display_name}` });
}

async function signOut(app: App) {
  await pressInSettings(app, SIGN_OUT);
  await waitFor(() => expect(screen.queryByRole("link", { name: /^Signed in as/ })).toBeNull());
  await app.go("/app/check-in");
  await guestPage();
}

/** No destination, arrival, contact or link, also not in the address of a button. */
function nothingOfHersIsHere() {
  expect(document.body.innerHTML).not.toMatch(/Saddar|18:30|Sana|secret-1|923012345678|still running/);
  expect(lateLine()).toBeUndefined();
}

test.each(LEAVING)("$what, done but the reply is lost: nothing of her trip is left at this tab", async (one) => {
  const app = await startInSettings({ browserHistory: true });
  loseReply(app, one);
  await one.press(app);
  await signedOutText(); // the page asks who is signed in
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
  expect(main().queryByRole("button", { name: "Remove this from the screen" })).toBeNull(); // there is nothing to remove

  const step = async (way: () => void, path: string) => {
    way();
    await waitFor(() => expect(app.router.state.location.pathname).toBe(path));
    await screen.findByRole("heading", { level: 1 });
    nothingOfHersIsHere();
  };
  await step(() => window.history.back(), "/app/settings");
  await step(() => window.history.back(), "/app/check-in");
  await guestPage();
  await step(() => window.history.forward(), "/app/settings");
  app.unmount();
  renderApp("/app/check-in"); // loaded again
  await guestPage();
  nothingOfHersIsHere();
});

test.each(LEAVING)("$what with a lost reply, and then someone else signs in: an empty form", async (one) => {
  const app = await startInSettings();
  loseReply(app, one);
  await one.press(app);
  await signedOutText();
  await app.go("/app/check-in");
  await guestPage();
  await signIn(app, BILAL);
  await main().findByRole("heading", { name: "Start a trip" });
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("");
  expect(main().getByLabelText<HTMLInputElement>(/When do you expect to arrive/).value).toBe("");
  nothingOfHersIsHere();
});

test.each(LEAVING)("$what that finds the session already over leaves nothing of her trip", async (one) => {
  const app = await startInSettings();
  app.server.answers[one.request] = () => {
    app.server.account = null;
    return signInRequired();
  };
  await one.press(app);
  await screen.findByText("You are signed out on this device");
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

test.each(LEAVING)("$what: a late reply to Check-in does not bring the trip back", async (one) => {
  const app = await openCheckIn();
  const answered = hold(app, "POST /api/trips/checkin");
  await app.press("Add 15 minutes");
  app.server.answers[one.request] = noReply;
  await pressInSettings(app, one);
  await noReplyText();
  await answered();
  await endSession(app);
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

test("a new link that arrives after she has signed out is not kept", async () => {
  const app = await openCheckIn();
  const answered = hold(app, "POST /api/trips/share");
  await app.press("Make a new link");
  app.server.answers[SIGN_OUT.request] = noReply;
  await pressInSettings(app, SIGN_OUT);
  await noReplyText();
  await answered();
  await app.go("/app/check-in");
  await tripHeading();
  expect(address()).toBeUndefined();
});

test.each(LEAVING)("$what of a late trip never arrives: she is still signed in, and the trip loads again", async (one) => {
  const app = await openCheckIn();
  await app.go("/app/settings");
  await arrivalTimePasses();
  app.server.answers[one.request] = noReply;
  await one.press(app);
  await noReplyText();
  await app.go("/app/help");
  await comeBackToTheTab();
  const asked = app.requests("GET /api/trips/current");
  app.server.trip = { ...TRIP, destination_name: "Saddar", expected_arrival: "2026-12-25T13:20:00Z" };
  await app.go("/app/check-in");
  await tripHeading();
  expect(app.requests("GET /api/trips/current")).toBe(asked + 1);
  expect(text()).toContain("Arrival at 18:20 today"); // from the server, and not what this tab knew
  expect(main().getByRole("button", { name: "I'm OK" })).toBeDefined();
  expect(text()).not.toMatch(/signed out/);
  await app.go("/app/help");
  expect(lateLine()).toBeDefined();
  expect(document.body.textContent).not.toMatch(/signed out/);
});

test("Sign out: the trip goes at the press, and not only with the reply", async () => {
  const app = await openCheckIn();
  app.server.answers[SIGN_OUT.request] = () => new Promise(() => {});
  await app.go("/app/settings");
  await arrivalTimePasses();
  await SIGN_OUT.press(app);
  await waitFor(() => expect(lateLine()).toBeUndefined());
  await endSession(app); // and this does not look any more as if the session had ended by itself
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

test("Sign out: a contact that she opens after the press does not bring the trip back", async () => {
  const app = await openCheckIn();
  app.server.answers[SIGN_OUT.request] = () => new Promise(() => {});
  await pressInSettings(app, SIGN_OUT);
  await app.user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await within(screen.getByRole("dialog")).findByText("Your trip link still works");
  await endSession(app);
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

test("a position that waits for its turn is not sent once she has pressed Sign out", async () => {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  await app.press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(app, "POST /api/trips/checkin");
  await app.press("Add 15 minutes");
  await act(async () => browser.answer(HERE)); // the position is behind "Add 15 minutes"
  app.server.answers[SIGN_OUT.request] = () => new Promise(() => {});
  await pressInSettings(app, SIGN_OUT);
  await answered();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(app.requests("POST /api/trips/checkin")).toBe(2);
  expect(app.positions()).toEqual([]);
});

test("Sign out that the server refuses: the trip and the line about it are there again", async () => {
  const app = await openCheckIn();
  app.server.answers[SIGN_OUT.request] = refusal;
  await app.go("/app/settings");
  await arrivalTimePasses();
  const asked = app.requests("GET /api/trips/current");
  await SIGN_OUT.press(app);
  await screen.findByText(/Please wait a little/);
  await waitFor(() => expect(lateLine()).toBeDefined());
  expect(app.requests("GET /api/trips/current")).toBe(asked + 1);
  await app.go("/app/check-in");
  await tripHeading();
  expect(main().getByRole("button", { name: "I'm OK" })).toBeDefined();
});

test("Sign out, and she opens Check-in while it runs: when the reply is lost, the trip goes again", async () => {
  const app = await startInSettings();
  loseReply(app, SIGN_OUT);
  const answered = hold(app, SIGN_OUT.request);
  await SIGN_OUT.press(app);
  await app.go("/app/check-in");
  await tripHeading(); // she is still signed in
  await answered();
  await signedOutText();
  nothingOfHersIsHere();
  await app.go("/app/help");
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

test("Sign out while Check-in opens, and she signs in again in another tab: this page works as before", async () => {
  const browser = stubGeolocation();
  const app = await startInSettings();
  const answered = hold(app, SIGN_OUT.request);
  await SIGN_OUT.press(app);
  await app.go("/app/check-in");
  await tripHeading();
  await answered();
  await signedOutText();
  app.server.account = ACCOUNT;
  await comeBackToTheTab();
  await tripHeading();
  expect(text()).toMatch(/also puts your position on the link/);
  await app.press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
  await app.press("Make a new link");
  await waitFor(() => expect(address()).toBe(ADDRESS));
});

test("Sign out that never arrives while Check-in is open: the page goes on as before", async () => {
  const app = await startInSettings();
  app.server.answers[SIGN_OUT.request] = noReply;
  const answered = hold(app, SIGN_OUT.request);
  await SIGN_OUT.press(app);
  await app.go("/app/check-in");
  await tripHeading();
  const asked = app.requests("GET /api/trips/current");
  await answered();
  await waitFor(() => expect(app.requests("GET /api/trips/current")).toBe(asked + 1));
  await tripHeading();
  app.server.account = null; // later, the session ends by itself
  await app.press("I'm OK");
  await signedOutText();
  await tripHeading(); // so this page still knows her trip
});

test("Sign out, and the reply comes when she is on another page: she is a guest, and nothing is left", async () => {
  const app = await startInSettings();
  await arrivalTimePasses();
  const answered = hold(app, SIGN_OUT.request);
  await SIGN_OUT.press(app);
  await app.go("/app/map");
  expect(screen.getByRole("link", { name: "Signed in as Amina" })).toBeDefined();
  await answered();
  await waitFor(() => expect(screen.queryByRole("link", { name: "Signed in as Amina" })).toBeNull());
  nothingOfHersIsHere();
  await app.go("/app/check-in");
  await guestPage();
  nothingOfHersIsHere();
});

// "Delete account" that the server refuses

const WRONG = "That password is not right. Your account was not deleted.";
const wrongPassword = () => failure(403, "not_allowed", WRONG);

test.each([
  ["the password is wrong", wrongPassword, WRONG],
  ["there were too many tries", refusal, "Please wait a little."],
])("Delete account when %s: her trip, the address of its link and the line about it stay", async (_, answer, message) => {
  const app = await startInSettings();
  await arrivalTimePasses();
  app.server.answers[DELETE_ACCOUNT.request] = answer;
  const answered = hold(app, DELETE_ACCOUNT.request);
  const asked = app.requests("GET /api/trips/current");
  await DELETE_ACCOUNT.press(app);
  expect(lateLine()).toBeDefined();
  await answered();
  await screen.findByText(new RegExp(message));
  expect(lateLine()).toBeDefined();
  expect(app.requests("GET /api/trips/current")).toBe(asked); // nothing had to be put back
  await app.user.click(screen.getByRole("button", { name: "Keep my account" }));
  await app.go("/app/check-in");
  await tripHeading();
  expect(address()).toBe(ADDRESS);
});

/** No open trip, and the form is filled in. */
async function fillInTheForm() {
  const app = await openApp("/app/settings");
  app.server.trip = null;
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Start a trip" });
  fireEvent.change(arrivalField(), { target: { value: "20:30" } });
  await app.user.click(shareSwitch());
  expect([arrivalField().value, shareSwitch().checked]).toEqual(["20:30", true]);
  return app;
}
const arrivalField = () => main().getByLabelText<HTMLInputElement>(/When do you expect to arrive/);
const shareSwitch = () => main().getByRole<HTMLInputElement>("checkbox", { name: /^Share this trip with a link/ });

test("Delete account with a wrong password does not empty the form in Check-in", async () => {
  const app = await fillInTheForm();
  app.server.answers[DELETE_ACCOUNT.request] = wrongPassword;
  await pressInSettings(app, DELETE_ACCOUNT);
  await screen.findByText(new RegExp(WRONG));
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Start a trip" });
  expect([arrivalField().value, shareSwitch().checked]).toEqual(["20:30", true]);
});

test("Sign out that the server refuses, with a form that was filled in: nothing false is said", async () => {
  const app = await fillInTheForm();
  app.server.answers[SIGN_OUT.request] = refusal;
  await pressInSettings(app, SIGN_OUT);
  await screen.findByText(/Please wait a little/);
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Start a trip" });
  expect(arrivalField().value).toBe(""); // she wanted to go, so the form is empty
  expect(main().queryByRole("alert")).toBeNull();
  expect(text()).not.toMatch(/signed out|could not|not open any more|has ended/);
});

// A press on "Stop sharing" or "Make a new link" that failed outlives her session and the visit of someone else

const PRESSED = {
  "Stop sharing": "You pressed “Stop sharing”, but the link may still work.",
  "Make a new link": "You asked for a new link, but the old link may still work.",
};

/** `button` in Check-in does not reach the server. */
async function failToEndTheLink(button: keyof typeof PRESSED) {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  const works = app.server.answers["POST /api/trips/stop-sharing"]!;
  app.server.answers["POST /api/trips/stop-sharing"] = noReply;
  await app.press(button);
  await main().findByRole("alert");
  return { ...app, browser, stopWorksAgain: () => (app.server.answers["POST /api/trips/stop-sharing"] = works) };
}

/** Signed in again, she reads what she had pressed, and "I'm OK" is saved without her position. */
async function pressStillCounts(app: Awaited<ReturnType<typeof failToEndTheLink>>, button: keyof typeof PRESSED) {
  await tripHeading();
  expect(main().getByRole("alert").textContent).toContain(PRESSED[button]);
  await app.press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(app.browser.asked).not.toHaveBeenCalled();
  expect(app.positions()).toEqual([]);
}

test("a stop that failed, the session ends, she clears the screen and signs in: no position until the link is gone", async () => {
  const app = await failToEndTheLink("Stop sharing");
  await endSession(app);
  await app.press("Remove this from the screen");
  await guestPage();
  await signIn(app);
  await pressStillCounts(app, "Stop sharing");

  app.stopWorksAgain();
  await app.press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  await app.user.click(main().getByRole("checkbox", { name: /^Share my location when I check in/ }));
  await app.press("Make a link");
  await waitFor(() => expect(address()).toBe(ADDRESS));
  await app.press("I'm OK");
  await waitFor(() => expect(app.browser.asked).toHaveBeenCalledTimes(1));
  await act(async () => app.browser.answer(HERE));
  await waitFor(() => expect(app.positions()).toHaveLength(1));
  expect(main().queryByRole("alert")).toBeNull();
  expect(localStorage).toHaveLength(0);
});

test("a new link that failed, she signs out and in again: no position goes on the old link", async () => {
  const app = await failToEndTheLink("Make a new link");
  await signOut(app);
  await signIn(app);
  await pressStillCounts(app, "Make a new link");
});

test("a stop that failed still counts after someone else has used Check-in at this tab", async () => {
  const app = await failToEndTheLink("Stop sharing");
  await signOut(app);
  await signIn(app, BILAL);
  await main().findByRole("heading", { name: "Start a trip" });
  expect(text()).not.toMatch(/Stop sharing|may still work/);
  await signOut(app);
  await signIn(app);
  await pressStillCounts(app, "Stop sharing");
});

test("a stop that failed still counts after someone else has signed in in another tab", async () => {
  const app = await failToEndTheLink("Stop sharing");
  // The trip is asked for before this tab knows who is signed in now, and the server does not answer for him.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const send = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/me") await released;
    return send(url, init);
  });
  app.server.account = BILAL;
  await comeBackToTheTab();
  await screen.findByText(/Another account is signed in on this device now/);
  await tripHeading();
  expect(screen.getByRole("link", { name: `Signed in as ${ACCOUNT.display_name}` })).toBeDefined();
  await act(async () => release());
  await screen.findByRole("link", { name: "Signed in as Bilal" });
  await main().findByRole("heading", { name: "Start a trip" });

  await signOut(app);
  await signIn(app);
  await pressStillCounts(app, "Stop sharing");
});

test.each(LEAVING)("$what that fails does not undo a press on Stop sharing", async (one) => {
  const app = await failToEndTheLink("Stop sharing");
  app.server.answers[one.request] = noReply;
  await pressInSettings(app, one);
  await noReplyText();
  await app.go("/app/check-in");
  await pressStillCounts(app, "Stop sharing");
});
