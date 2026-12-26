import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import type { components } from "../../services/api-types";
import { noteServerTime } from "../../services/clock";
import { renderApp, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";

type SharedTrip = components["schemas"]["SharedTripOut"];

/** 18:05 on Friday 25 December in Peshawar. */
const NOW = Date.parse("2026-12-25T13:05:00Z");
const inMinutes = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString().replace(".000Z", "Z");

const TRIP: SharedTrip = {
  destination_name: "Saddar",
  destination: { lat: 34.002, lon: 71.54 },
  expected_arrival: inMinutes(25),
  status: "active",
  last_location: null,
};
const PLACE = { lat: 34.0123, lon: 71.5432, at: inMinutes(-10) };

const refuse = (status: number, code: string, message: string) => () =>
  Response.json({ detail: { code, message } }, { status });
const ENDED = refuse(404, "not_found", "This link does not show a trip.");
const TOO_MANY = refuse(429, "rate_limited", "Too many tries in a short time.");
const OFFLINE = () => {
  throw new TypeError("Failed to fetch");
};

const dateOf = (time: number) => ({ Date: new Date(time).toUTCString(), "Cache-Control": "no-store" });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  noteServerTime(new Headers(dateOf(NOW)));
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

async function openPage(first: SharedTrip | (() => Response)) {
  const server = { answer: first, asked: [] as string[] };
  stubMe("guest"); // removes the stub after the test
  vi.stubGlobal("fetch", async (path: string) => {
    if (path === "/api/auth/me") return refuse(401, "sign_in_required", "Please sign in first.")();
    server.asked.push(path);
    return typeof server.answer === "function" ? server.answer() : Response.json(server.answer);
  });
  const app = renderApp("/t/some-token");
  await screen.findByRole("heading", { level: 1, name: "Shared trip" });
  const main = within(screen.getByRole("main"));
  return { ...app, main, server, text: () => screen.getByRole("main").textContent };
}

/** Time goes on, and the visitor looks at the page again. */
async function later(seconds: number) {
  vi.setSystemTime(Date.now() + seconds * 1000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
}

const mapOf = (main: ReturnType<typeof within>) =>
  main.findByRole("region", { name: "Map of the shared trip" }, { timeout: 5000 });

test("the page shows the destination and the arrival time, with the day and the zone", async () => {
  const { main, server, text } = await openPage(TRIP);
  await main.findByText("Saddar");
  expect(server.asked).toEqual(["/api/shared-trips/some-token"]);
  expect(text()).toContain("18:30 today, Friday 25 December");
  expect(text()).toContain("All times are in Peshawar");
  expect(text()).toMatch(/SheRoute tells nobody/);
});

test("it shows no location when that is off", async () => {
  const { main, text } = await openPage(TRIP);
  const map = await mapOf(main);
  expect(within(map).getByRole("img", { name: "Destination: Saddar" })).toBeDefined();
  expect(within(map).queryByRole("img", { name: /check-in/i })).toBeNull();
  expect(text()).toMatch(/This link shows no position/);
  expect(text()).not.toMatch(/recorded at/i);
  expect(main.queryByRole("link", { name: /last check-in/ })).toBeNull();
});

test("the place of the last check-in has its time and is not called the position now", async () => {
  const { main, text } = await openPage({ ...TRIP, last_location: PLACE });
  const map = await mapOf(main);
  expect(within(map).getByRole("img", { name: "Place of the last check-in, recorded at 17:55" })).toBeDefined();
  expect(text()).toMatch(/Recorded at 17:55, 10 minutes ago/);
  expect(text()).toMatch(/not a live position/);
  expect(text()).not.toMatch(/(she|they) (is|are) (here|now)|current (position|location)|live location/i);
  const link = main.getByRole("link", { name: /Open the place of the last check-in/ });
  expect(link.getAttribute("href")).toBe("https://www.openstreetmap.org/?mlat=34.0123&mlon=71.5432#map=17/34.0123/71.5432");
});

test.each([
  ["18:05", NOW],
  ["00:00", Date.parse("2026-12-25T19:00:00Z")], // a new day in Peshawar
])("a check-in of this moment, at %s, is not later than the last check", async (time, minute) => {
  vi.setSystemTime(minute);
  const trip = { ...TRIP, last_location: { ...PLACE, at: new Date(minute + 200).toISOString() } };
  // The reply has its own time only in whole seconds, and the server can be a second late with it.
  const { main, server, text } = await openPage(() => Response.json(trip, { headers: dateOf(minute - 1000) }));
  await main.findByText("Saddar");
  expect(text()).toContain(`Recorded at ${time}, less than a minute ago`);
  expect(text()).toContain(`Last checked at ${time}.`);

  server.answer = OFFLINE;
  await later(31);
  await main.findByText("This page could not be refreshed");
  expect(text()).toContain(`The trip is shown as it was at ${time}.`);
});

test("late is said without a guess about the reason", async () => {
  const { main, text } = await openPage({ ...TRIP, expected_arrival: inMinutes(-5), status: "overdue" });
  expect(await main.findByText("The arrival time has passed")).toBeDefined();
  expect(text()).toMatch(/This does not say why/);
  expect(text()).toMatch(/Emergency button/);
  expect(text()).not.toMatch(/\b(danger(ous)?|unsafe|15|1122|1043|help is coming)\b/);
});

test("the arrival time passes while the page is open", async () => {
  const { main } = await openPage(TRIP);
  await main.findByText("Saddar");
  expect(main.queryByText("The arrival time has passed")).toBeNull();
  await later(26 * 60);
  expect(await main.findByText("The arrival time has passed")).toBeDefined();
});

test("a link that never worked, or has ended, says so and is not asked again", async () => {
  const { main, server } = await openPage(ENDED);
  expect(await main.findByRole("heading", { name: "This link has ended" })).toBeDefined();
  expect(main.queryByRole("button", { name: "Try again" })).toBeNull();
  await later(120);
  expect(server.asked).toHaveLength(1);
});

test("when the link ends while the page is open, everything about the trip goes away and stays away", async () => {
  const { main, server, text } = await openPage({ ...TRIP, last_location: PLACE });
  await mapOf(main);
  server.answer = ENDED;
  await later(31);
  await main.findByRole("heading", { name: "This link has ended" });
  const isEmpty = () => {
    expect(text()).not.toMatch(/Saddar|18:30|17:55|71\.54/);
    expect(main.queryByRole("region")).toBeNull();
  };
  isEmpty();
  server.answer = OFFLINE;
  await later(31);
  isEmpty();
  await main.findByRole("heading", { name: "This link has ended" });
});

test("a 404 that is not from SheRoute does not end the page", async () => {
  const { main, server, text } = await openPage({ ...TRIP, last_location: PLACE });
  await mapOf(main);
  server.answer = () => new Response("<h1>Not Found</h1>", { status: 404, headers: { "Content-Type": "text/html" } });
  await later(31);
  await main.findByText(/This page could not be refreshed/);
  expect(text()).toContain("Saddar");
  expect(main.queryByRole("heading", { name: "This link has ended" })).toBeNull();
  server.answer = { ...TRIP, last_location: PLACE };
  await later(31);
  await waitFor(() => expect(text()).toMatch(/Recorded at 17:55/));
});

test.each([
  ["429", TOO_MANY, /Too many tries/],
  ["no network", OFFLINE, /could not reach SheRoute/],
])("%s: an old place does not stay on the screen", async (_, failure, reason) => {
  const { main, server, text } = await openPage({ ...TRIP, last_location: PLACE });
  const map = await mapOf(main);
  server.answer = failure;
  await later(31);
  expect((await main.findByText(/This page could not be refreshed/)).closest("div")!.textContent).toMatch(reason);
  expect(text()).not.toMatch(/17:55|34\.0123/);
  expect(text()).toMatch(/so no position is shown/);
  expect(within(map).queryByRole("img", { name: /check-in/i })).toBeNull();
  expect(main.queryByRole("link", { name: /last check-in/ })).toBeNull();
  expect(text()).toContain("as it was at 18:05");

  server.answer = { ...TRIP, last_location: PLACE };
  await later(31);
  await waitFor(() => expect(text()).toMatch(/Recorded at 17:55/));
  expect(text()).not.toMatch(/could not be refreshed/);
});

test("after a long pause, the old place is gone before the new answer is there", async () => {
  const { main, server, text } = await openPage({ ...TRIP, last_location: PLACE });
  await mapOf(main);
  let arrive = (_: Response) => {};
  server.answer = () => new Promise<Response>((resolve) => (arrive = resolve)) as unknown as Response;
  await later(3600);
  expect(text()).not.toMatch(/17:55|34\.0123/);
  await act(async () => arrive(Response.json({ ...TRIP, expected_arrival: inMinutes(90), last_location: PLACE })));
  await waitFor(() => expect(text()).toMatch(/Recorded at 17:55, 1 hour 10 minutes ago/));
});

test("coming back to the page does not ask more often than every 30 seconds", async () => {
  const { main, server } = await openPage(TRIP);
  await main.findByText("Saddar");
  await later(10);
  await later(10);
  expect(server.asked).toHaveLength(1);
  await later(11);
  await waitFor(() => expect(server.asked).toHaveLength(2));
});

test("a first answer that fails can be asked for again", async () => {
  const { main, server, user } = await openPage(OFFLINE);
  expect((await main.findByRole("alert")).textContent).toMatch(/could not reach SheRoute/);
  server.answer = TRIP;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await main.findByText("Saddar")).toBeDefined();
});

test.each(WAYS_TO_LOAD_AGAIN)("the focus goes to the heading of the page when %s", async (_, loadAgain) => {
  const { main, server } = await openPage(OFFLINE);
  const button = await main.findByRole("button", { name: "Try again" });
  let arrive!: (response: Response) => void;
  server.answer = () => new Promise<Response>((resolve) => (arrive = resolve)) as unknown as Response;
  await loadAgain(button);
  const heading = main.getByRole("heading", { level: 1, name: "Shared trip" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(main.getByRole("status").textContent).toBe("Loading the trip");
  await act(async () => arrive(Response.json(TRIP)));
  await main.findByText("Saddar");
  expect(document.activeElement).toBe(heading);
});

test("the address stays private: not for search engines, not in the title, not in a link to another site", async () => {
  const { main } = await openPage({ ...TRIP, last_location: PLACE });
  await mapOf(main);
  const meta = (name: string) => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
  expect(meta("robots")).toBe("noindex");
  expect(meta("referrer")).toBe("strict-origin");
  expect(document.title).toBe("Shared trip | SheRoute");
  const outside = [...document.querySelectorAll("a")].filter(({ origin }) => origin !== window.location.origin);
  expect(outside.length).toBeGreaterThan(0);
  for (const link of outside) {
    expect(link.rel).toContain("noreferrer");
    expect(link.href).not.toContain("some-token");
  }
});

test("a place outside Peshawar is on the map too", async () => {
  const { main } = await openPage({ ...TRIP, last_location: { ...PLACE, lat: 34.2, lon: 71.9 } });
  const map = await mapOf(main);
  expect(within(map).getByRole("img", { name: /^Place of the last check-in/ })).toBeDefined();
});
