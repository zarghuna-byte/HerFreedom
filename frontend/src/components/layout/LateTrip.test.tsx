import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { api } from "../../services/api";
import { ACCOUNT, renderApp, stubMe } from "../../test-utils";

// Stand-ins, so that these tests stay the same while the real pages are built.
const { Page } = vi.hoisted(() => ({ Page: () => <h1>A page</h1> }));
vi.mock("../../pages/NearbyHelp", () => ({ default: Page }));
vi.mock("../../pages/SafetyMap", () => ({ default: Page }));
vi.mock("../../pages/LandingPage", () => ({ default: Page }));
vi.mock("../../pages/Settings", async () => {
  const { useQueryClient } = await import("@tanstack/react-query");
  const { changeAccount } = await import("../../hooks/useMe");
  const { ACCOUNT } = await import("../../test-utils");
  function Settings() {
    const client = useQueryClient();
    return (
      <>
        <h1>A page</h1>
        <button onClick={() => changeAccount(client, ACCOUNT)}>Save a new password</button>
        <button onClick={() => changeAccount(client, { ...ACCOUNT, id: "account-2" })}>Someone else signs in</button>
        <button onClick={() => changeAccount(client, null)}>Sign out</button>
      </>
    );
  }
  return { default: Settings };
});

/** 18:05 in Peshawar. She wants to arrive at 18:30. */
const NOW = Date.parse("2026-12-25T13:05:00Z");
const TRIP = {
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 34.002, lon: 71.54 },
  expected_arrival: "2026-12-25T13:30:00Z",
  status: "active",
  share_enabled: false,
  share_location: false,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: null,
  last_checkin_at: null,
  last_location: null,
};
const TEXT = "The arrival time of your trip has passed. Open Safety Check-in";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

async function openApp(path: string) {
  const server = {
    me: "signed in" as "signed in" | "guest" | "offline",
    trip: TRIP as typeof TRIP | null,
    asked: [] as string[],
  };
  stubMe("guest"); // removes the stub after the test
  vi.stubGlobal("fetch", async (url: string) => {
    server.asked.push(url);
    if (server.me === "offline") throw new TypeError("Failed to fetch");
    if (server.me === "guest") {
      return Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 });
    }
    return Response.json(url === "/api/auth/me" ? ACCOUNT : url === "/api/trips/current" ? server.trip : []);
  });
  const { router } = renderApp(path);
  await screen.findByRole("heading", { level: 1 });
  await screen.findByRole("link", { name: "Signed in as Amina" });
  return {
    server,
    go: (to: string) => act(() => router.navigate(to)),
    line: () => screen.queryAllByRole("status").find((status) => status.textContent === TEXT),
    tripRequests: () => server.asked.filter((url) => url.startsWith("/api/trips")).length,
  };
}

/** She has looked at her trip and goes to another page. */
async function openWithTrip() {
  const app = await openApp("/app/check-in");
  await screen.findByRole("heading", { name: "Your trip to Saddar" });
  await app.go("/app/help");
  return app;
}

/** Time goes on, and she looks at the page again. */
async function later(minutes: number) {
  vi.setSystemTime(Date.now() + minutes * 60_000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
}

/** The page hears of a change in the query cache a moment later. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

test("when the arrival time passes, the page says so once and without a request", async () => {
  const { go, line, tripRequests } = await openWithTrip();
  const asked = tripRequests();
  const waiting = screen.getAllByRole("status"); // there before the text, or a screen reader would not read it
  const focused = document.activeElement;
  await later(24);
  expect(line()).toBeUndefined();
  await later(2);
  const shown = line()!;
  expect(waiting).toContain(shown);
  expect(within(shown).getByRole("link", { name: "Open Safety Check-in" }).getAttribute("href")).toBe("/app/check-in");
  expect(document.activeElement).toBe(focused);

  await go("/app/map");
  expect(line()).toBe(shown); // the same element, so it is not read out again
  expect(tripRequests()).toBe(asked);
});

test("a trip that the server calls overdue is late, also when the clock of the phone is behind", async () => {
  const { go, line, server } = await openApp("/app/help");
  server.trip = { ...TRIP, status: "overdue" };
  await go("/app/check-in");
  await screen.findByRole("heading", { name: "Your trip to Saddar" });
  await go("/app/help");
  expect(line()).toBeDefined();
});

test("the line stays when the network is gone", async () => {
  const { line, server } = await openWithTrip();
  await later(26);
  server.me = "offline";
  await later(2);
  await screen.findByRole("button", { name: "Account not loaded. Try again" });
  expect(line()).toBeDefined();
});

test("Safety Check-in has its own text, and the pages outside the app have none", async () => {
  const { go, line } = await openWithTrip();
  await later(26);
  await go("/app/check-in");
  await screen.findByText("Your arrival time has passed");
  expect(line()).toBeUndefined();
  await go("/");
  expect(line()).toBeUndefined();
});

test("the trip is still known after a long visit to a page outside the app", async () => {
  const { go, line } = await openWithTrip();
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  await go("/");
  await act(() => vi.advanceTimersByTimeAsync(26 * 60_000));
  vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
  await go("/app/help");
  await waitFor(() => expect(line()).toBeDefined());
});

test("the line goes away with the trip", async () => {
  const { go, line, server } = await openWithTrip();
  await later(26);
  server.trip = null;
  await go("/app/check-in");
  await screen.findByRole("heading", { name: "Start a trip" });
  await go("/app/help");
  expect(line()).toBeUndefined();
});

test("the line stays when the same person has a new password, and nobody else gets it", async () => {
  const { go, line, tripRequests } = await openWithTrip();
  await later(26);
  await go("/app/settings");
  const asked = tripRequests();
  fireEvent.click(screen.getByRole("button", { name: "Save a new password" }));
  await settle();
  expect(line()).toBeDefined();
  expect(tripRequests()).toBe(asked);
  fireEvent.click(screen.getByRole("button", { name: "Someone else signs in" }));
  await waitFor(() => expect(line()).toBeUndefined());
  fireEvent.click(screen.getByRole("button", { name: "Save a new password" })); // the first person is back
  await settle();
  expect(line()).toBeUndefined();
});

test("after she signs out herself, the line does not come back with her", async () => {
  const { go, line } = await openWithTrip();
  await later(26);
  await go("/app/settings");
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(line()).toBeUndefined());
  fireEvent.click(screen.getByRole("button", { name: "Save a new password" }));
  await settle();
  expect(line()).toBeUndefined();
});

test("a guest sees no line", async () => {
  const { line, server } = await openWithTrip();
  await later(26);
  expect(line()).toBeDefined();
  server.me = "guest";
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
  await waitFor(() => expect(line()).toBeUndefined());
});

test("before she has opened Safety Check-in, nothing is known and nothing is asked", async () => {
  const { line, tripRequests } = await openApp("/app/help");
  await later(26);
  expect(line()).toBeUndefined();
  expect(tripRequests()).toBe(0);
});
