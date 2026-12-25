import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { api } from "../../services/api";
import { failure, signInRequired, stubServer } from "../../test-server";
import { ACCOUNT, renderApp, stubGeolocation } from "../../test-utils";

// What she does in Settings, and what Safety Check-in makes of it. Both pages are the real ones.

vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));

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
  contact_id: null,
  demo_notification: null,
  shared_since: "2026-12-25T13:00:00Z",
  last_checkin_at: null,
  last_location: null,
};
type Trip = Omit<typeof TRIP, "shared_since"> & { shared_since: string | null };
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
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

const main = () => within(screen.getByRole("main"));
const text = () => screen.getByRole("main").textContent!;
const tripHeading = () => screen.findByRole("heading", { name: "Your trip to Saddar" });

/** The app with an open trip that shares her position. Change `server.trip` to change what the server has. */
async function openApp(path: string) {
  const server = Object.assign(stubServer(ACCOUNT), { trip: TRIP as Trip });
  const forHer = (answer: () => unknown) => () => (server.account ? answer() : signInRequired());
  server.answers = {
    "GET /api/contacts": forHer(() => [{ id: "c1", name: "Sana", phone: null }]),
    "GET /api/trips/current": forHer(() => server.trip),
    "POST /api/trips/checkin": forHer(() => server.trip),
    "POST /api/trips/stop-sharing": forHer(() => {
      server.trip = { ...server.trip, share_enabled: false, share_location: false, shared_since: null };
      return server.trip;
    }),
  };
  const { router, user } = renderApp(path);
  await screen.findByRole("heading", { level: 1 });
  const go = (to: string) => act(() => router.navigate(to));
  return {
    server,
    user,
    go,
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
  await act(() => api.get("/api/trips").catch(() => {}));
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

// Signing out and deleting the account

const LEAVING = [
  {
    what: "Sign out",
    request: "POST /api/auth/logout",
    press: async ({ user }: App) => user.click(await screen.findByRole("button", { name: "Sign out" })),
  },
  {
    what: "Delete account",
    request: "DELETE /api/account",
    press: async ({ user }: App) => {
      await user.click(await screen.findByRole("button", { name: "Delete my account" }));
      const dialog = within(screen.getByRole("dialog"));
      await user.type(dialog.getByLabelText("Password"), "made-up password");
      await user.click(dialog.getByRole("button", { name: "Delete account" }));
    },
  },
];

const lateLine = () => screen.queryAllByRole("status").find((status) => status.textContent === LATE);

async function pressInSettings(app: App, { press }: (typeof LEAVING)[number]) {
  await app.go("/app/settings");
  await press(app);
}

test.each(LEAVING)("$what with a lost reply: the next person at the tab does not see the trip", async (one) => {
  const app = await openCheckIn();
  app.server.answers[one.request] = () => {
    app.server.account = null;
    return noReply();
  };
  await pressInSettings(app, one);
  await screen.findByText(/We could not reach SheRoute/);
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "You are signed out on this device" });
  expect(text()).not.toMatch(/Saddar|18:30|still running/);
  await app.go("/app/help");
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|18:30/);
});

test.each(LEAVING)("$what: the trip goes at the press, and not only with the reply", async (one) => {
  const app = await openCheckIn();
  app.server.answers[one.request] = () => new Promise(() => {});
  await app.go("/app/settings");
  vi.setSystemTime(NOW + 26 * 60_000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
  await waitFor(() => expect(lateLine()).toBeDefined());
  await one.press(app);
  await waitFor(() => expect(lateLine()).toBeUndefined());
  await endSession(app); // and this does not look any more as if the session had ended by itself
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|18:30/);
});

test.each(LEAVING)("$what: a late reply to Check-in does not bring the trip back", async (one) => {
  const app = await openCheckIn();
  const answered = hold(app, "POST /api/trips/checkin");
  await app.press("Add 15 minutes");
  app.server.answers[one.request] = noReply;
  await pressInSettings(app, one);
  await screen.findByText(/We could not reach SheRoute/);
  await answered();
  await endSession(app);
  await app.go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|18:30/);
});

test.each(LEAVING)("$what with a lost reply, when she is still signed in: the trip loads again", async (one) => {
  const app = await openCheckIn();
  app.server.answers[one.request] = noReply;
  await pressInSettings(app, one);
  await screen.findByText(/We could not reach SheRoute/);
  const asked = app.requests("GET /api/trips/current");
  app.server.trip = { ...TRIP, expected_arrival: "2026-12-25T13:45:00Z" };
  await app.go("/app/check-in");
  await tripHeading();
  expect(app.requests("GET /api/trips/current")).toBe(asked + 1);
  expect(text()).toContain("Arrival at 18:45 today"); // from the server, and not what this tab knew
  expect(main().getByRole("button", { name: "I'm OK" })).toBeDefined();
});

test.each(LEAVING)("$what that the server refuses: the trip loads again, also for the line about a late trip", async (one) => {
  const app = await openCheckIn();
  app.server.answers[one.request] = refusal;
  await app.go("/app/settings");
  const asked = app.requests("GET /api/trips/current");
  app.server.trip = { ...TRIP, status: "overdue" };
  await one.press(app);
  await screen.findByText(/Please wait a little/);
  await waitFor(() => expect(lateLine()).toBeDefined());
  expect(app.requests("GET /api/trips/current")).toBe(asked + 1);
  await app.go("/app/check-in");
  await tripHeading();
  expect(main().getByRole("button", { name: "I'm OK" })).toBeDefined();
});

test.each(LEAVING)("$what that fails does not undo a press on Stop sharing", async (one) => {
  const browser = stubGeolocation();
  const app = await openCheckIn();
  app.server.answers["POST /api/trips/stop-sharing"] = noReply;
  app.server.answers[one.request] = noReply;
  await app.press("Stop sharing");
  await waitFor(() => expect(text()).toMatch(/the link may still work/));
  await pressInSettings(app, one);
  await screen.findByText(/We could not reach SheRoute/);
  await app.go("/app/check-in");
  await tripHeading();
  expect(main().getByRole("alert").textContent).toMatch(/You pressed “Stop sharing”, but the link may still work/);
  await app.press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(browser.asked).not.toHaveBeenCalled();
  expect(app.positions()).toEqual([]);
});
