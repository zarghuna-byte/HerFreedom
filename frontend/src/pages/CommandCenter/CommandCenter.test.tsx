import { readFileSync } from "node:fs";

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ACCOUNT, listenIn, renderApp, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";
import { keepPress, readPress } from "../SafetyCheckIn/press";
import type { components } from "../../services/api-types";
import { FACILITIES, GROUPS, hotspots, incidents, REPORTS, SUMMARY as AREA } from "../SafetyMap/fixtures";
import {
  EMPTY,
  FEW,
  guestSummary,
  type HerSummary,
  herSummary,
  LOOKING,
  MANY,
  MONTHS,
  NO_HOTSPOTS,
  type OpenTrip,
  ROUTES,
  TRIP,
} from "./fixtures";

type Reply = () => object | Promise<object>;
const STUDY: components["schemas"]["MlResults"] = JSON.parse(
  readFileSync(`${import.meta.dirname}/../../../../data/processed/ml_results.json`, "utf8"),
);

const PATHS = {
  me: "/api/auth/me",
  summary: "/api/dashboard/summary",
  study: "/api/models/metrics",
  incidents: "/api/map/incidents",
  hotspots: "/api/map/hotspots",
  facilities: "/api/map/facilities",
  area: "/api/map/area-summary",
  trip: "/api/trips/current",
  complete: "/api/trips/complete",
  contacts: "/api/contacts",
  signOut: "/api/auth/logout",
};
type Name = keyof typeof PATHS;

const failure = (status: number, code: string, message: string) => () =>
  Response.json({ detail: { code, message } }, { status });
const broken = failure(500, "server_error", "Something went wrong on our side.");
const busy = failure(503, "too_busy", "SheRoute is busy with other maps.");
const guest = failure(401, "sign_in_required", "Please sign in first.");
const offline: Reply = () => Promise.reject(new TypeError("Failed to fetch"));
const never: Reply = () => new Promise(() => {});
const amina: Reply = () => ACCOUNT;
const BUSHRA = { ...ACCOUNT, id: "account-2", display_name: "Bushra" };
const bushra: Reply = () => BUSHRA;

/** Answers the page. Without other answers it is a new installation, and nobody is signed in. */
function stubServer(answers: Partial<Record<Name, Reply>>) {
  const replies: Record<Name, Reply> = {
    me: guest,
    summary: () => EMPTY,
    study: () => STUDY,
    incidents: () => incidents([], "The API has no reports for the map."),
    hotspots: () => hotspots(),
    facilities: () => FACILITIES,
    area: () => AREA,
    trip: guest,
    complete: guest,
    contacts: () => [],
    signOut: offline,
    ...answers,
  };
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const name = (Object.keys(PATHS) as Name[]).find((key) => PATHS[key] === input);
    if (!name) throw new Error(`The page asked for ${String(input)}`);
    const reply = await replies[name]();
    return reply instanceof Response ? reply : Response.json(reply);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    answer: (name: Name, reply: Reply) => void (replies[name] = reply),
    calls: () => fetchMock.mock.calls,
    asked: (name: Name) => fetchMock.mock.calls.filter(([url]) => url === PATHS[name]).length,
  };
}

/** 18:05 in Peshawar, on Friday 25 December. */
const NOW = Date.parse("2026-12-25T13:05:00Z");

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

const main = () => screen.getByRole("main");
const inMain = () => within(main());
const region = (name: string) => within(screen.getByRole("region", { name }));
/** Words as a reader gets them, without the line breaks of the layout. */
const textOf = (element: Element) => element.textContent!.replace(/\s+/g, " ").trim();
const words = () => textOf(main());
/** What a screen reader is told by itself. The map and the chart have their own words, with their own tests. */
const told = () =>
  [...main().querySelectorAll('[role="status"], [role="alert"]')]
    .filter((one) => !one.closest("section[aria-labelledby=map-heading]"))
    .map(textOf)
    .filter((text) => text !== "");

/** Time goes on, at least by a second, and she comes back to this tab. */
async function comeBack(minutes = 0) {
  vi.setSystemTime(Date.now() + minutes * 60_000 + 1000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
}

const CHECKED = /^Checked for new reports at \d\d:\d\d\.$/;
const CHANGED = "Checked for new reports at 18:05. The numbers have changed.";
const LOADING = "Loading the numbers.";
const NOBODY = "Sign in to see your trip";
const PATTERN = /A pattern in reports, not proof that a place is dangerous\./;
/** Words that only fit a person who is signed in. */
const PERSONAL = /your trip to|saved comparison|route history|no open trip|recent routes$/i;

async function open(answers: Partial<Record<Name, Reply>> = {}) {
  const server = stubServer(answers);
  const app = renderApp("/app");
  await screen.findByRole("heading", { level: 1, name: "Command Center" }, { timeout: 5000 });
  return { ...server, ...app };
}

/** The page with an answer about the numbers. */
async function openPage(answers: Partial<Record<Name, Reply>> = {}) {
  const app = await open(answers);
  await inMain().findAllByText(CHECKED);
  return app;
}

const signedIn = (hers: Partial<HerSummary> = {}, more: Partial<Record<Name, Reply>> = {}) =>
  openPage({ me: amina, summary: () => herSummary(hers), trip: () => Response.json(null), ...more });

// What everyone sees

test("a guest gets one answer for the numbers, and the page asks nothing about a person", async () => {
  const { asked, calls } = await openPage({ summary: () => MANY });
  expect(asked("summary")).toBe(1);
  expect(asked("trip")).toBe(0);
  const [, init] = calls().find(([url]) => url === PATHS.summary)!;
  expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
});

test("the headings lead through the page in order, on an empty and on a full page", async () => {
  const levels = () => inMain().getAllByRole("heading").map((heading) => Number(heading.tagName[1]));
  const { answer } = await openPage({ me: amina, summary: () => herSummary({}, EMPTY), trip: never });
  for (const next of [() => herSummary({ current_trip: TRIP, recent_routes: ROUTES }), null]) {
    const found = levels();
    expect(found.filter((level) => level === 1)).toHaveLength(1);
    expect(found[0]).toBe(1);
    found.forEach((level, n) => expect(level - (found[n - 1] ?? 0)).toBeLessThanOrEqual(1));
    if (!next) break;
    answer("summary", next);
    await comeBack();
    await inMain().findByText("Your recent routes");
    await inMain().findByRole("heading", { name: "Your trip to Saddar" });
  }
});

test("the ways to SafeRoute, Nearby Help and Check-in are there at once, before any answer", async () => {
  await open({ me: never, summary: never, incidents: never, hotspots: never, facilities: never });
  const ways = within(inMain().getByRole("navigation", { name: "Where to next?" })).getAllByRole("link");
  expect(ways.map((way) => way.getAttribute("href"))).toEqual(["/app/route", "/app/help", "/app/check-in"]);
  expect(ways.map((way) => textOf(way)).join()).toMatch(/SafeRoute.*Nearby Help.*Safety Check-in/);
});

test("while the numbers load, the page says so one time and has no number and no good news", async () => {
  await open({ summary: never, incidents: never, hotspots: never, facilities: never });
  await inMain().findByText(NOBODY);
  expect(told()).toEqual([LOADING]);
  expect(words()).not.toMatch(/\bno\b.*report|not available/i);
  // The only numbers are sizes that do not come from an answer.
  expect(words().replace(/250 m|1 km|three routes/g, "")).not.toMatch(/\d/);
});

test("an empty database reads as “not known”, never as good news or as a made-up number", async () => {
  await openPage();
  const numbers = region("Peshawar in public data");
  const cards = numbers.getAllByRole("heading", { level: 3 }).map(textOf);
  expect(cards).toEqual([
    "Community reports",
    "Hotspots on the map",
    "Facilities on the map",
    "Route alternatives",
    "Map data about walkways",
    "Map data about street lighting",
  ]);
  expect(numbers.getAllByText("Not available")).toHaveLength(3);
  expect(numbers.getByText("The API has no reports. That does not mean lower risk.")).toBeDefined();
  expect(numbers.getByText("The API has too few reports to look.")).toBeDefined();
  expect(numbers.getByText("The API explains hotspots. The API explains reports.")).toBeDefined(); // what they miss
  expect(numbers.queryByText(/^0( |$)/)).toBeNull();

  const reported = region("What people reported");
  expect(reported.getByText("The API has no reports. That does not mean lower risk.")).toBeDefined();
  expect(reported.getByText("The API shows no months below 30 reports.")).toBeDefined();
  expect(reported.queryByRole("figure")).toBeNull();
  expect(reported.getByRole("link", { name: "Report a problem" }).getAttribute("href")).toBe("/app/reports");
});

test.each<[string, typeof NO_HOTSPOTS, number]>([
  ["none was found", { ...NO_HOTSPOTS, available: true, plain: "No clear concentration in the reports." }, 0],
  ["some were found", MANY.indicators.find(({ key }) => key === "hotspots")!, 1],
  ["nobody could look", NO_HOTSPOTS, 0],
])("when %s, the hotspots never stand without the remark of the API", async (_, found, times) => {
  await openPage({ summary: () => guestSummary(36, MONTHS, found) });
  const numbers = region("Peshawar in public data");
  const card = within(numbers.getByText(found.plain).parentElement!);
  expect(card.getByRole("heading", { name: "Hotspots on the map" })).toBeDefined();
  expect(card.queryAllByText(PATTERN)).toHaveLength(times); // the card has only the short one
  expect(card.queryByText(/The API explains hotspots\./)).toBeNull();
  expect(numbers.getAllByText(/The API explains hotspots\./)).toHaveLength(1);
});

test("no sentence of the two remarks stands twice", async () => {
  const shared = "People choose to send a report. Many events are never reported.";
  const notes: Record<string, string> = {
    reports: `A report counts in its 250 m square. ${shared}`,
    hotspots: `The search can miss groups. ${shared}`,
  };
  const indicators = MANY.indicators.map((one) => ({
    ...one,
    evidence: { ...one.evidence, note: notes[one.key] ?? one.evidence.note },
  }));
  await openPage({ summary: () => ({ ...MANY, indicators }) });
  const remark = region("Peshawar in public data").getByText(/^The search can miss groups\./);
  expect(textOf(remark)).toBe(`The search can miss groups. ${shared} A report counts in its 250 m square.`);
});

test("below 30 reports, the newest reports are there and the trend says why it is not", async () => {
  await openPage({ summary: () => FEW, incidents: () => incidents() });
  const reported = region("What people reported");
  const list = reported.getAllByRole("listitem").map(textOf);
  expect(list).toHaveLength(3);
  expect(list[0]).toContain("Poor lighting");
  expect(list[0]).toContain("November 2026, evening");
  expect(list[0]).toContain("Verified");
  await waitFor(() =>
    expect(textOf(reported.getAllByRole("listitem")[0]!)).toMatch(/In a square about \d+ m from City Hospital/),
  );
  expect(reported.getByText("The API shows no months below 30 reports.")).toBeDefined();
  expect(reported.queryByRole("figure")).toBeNull();
  expect(reported.queryByRole("link", { name: "Report a problem" })).toBeNull();
});

test("the check of a report has the same two colours as in the list of all reports", async () => {
  await openPage({ summary: () => FEW });
  const reported = region("What people reported");
  expect(reported.getAllByText("Verified")[0]!.className).toContain("text-mint");
  expect(reported.getAllByText("Unverified")[0]!.className).toContain("text-amber");
});

test("without the names of places, a report still says where its square is", async () => {
  await openPage({ summary: () => FEW, facilities: broken });
  await region("What people reported").findAllByText("In a square at latitude 34.00125, longitude 71.50125");
});

test("from 30 reports on, the months are a chart with its reason and the way to all counts", async () => {
  const { user } = await openPage({ summary: () => MANY });
  const chart = within(screen.getByRole("figure", { name: "Reports by month" }));
  expect(chart.getByText("The API says that this month is not over.")).toBeDefined();
  expect(chart.getByRole("img").getAttribute("aria-label")).toContain("No public report: November 2026.");
  await user.click(chart.getByRole("button", { name: /All numbers in a table/ }));
  expect(chart.getByRole("row", { name: "December 2026, so far 12" })).toBeDefined();
  expect(chart.getByRole("row", { name: "November 2026 No public report" })).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Why am I seeing this? Reports by month" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reports by month" }));
  expect(dialog.getByText("The API says what can make the months misleading.")).toBeDefined();
  await user.keyboard("{Escape}");
  const link = region("What people reported").getByRole("link", { name: "All counts in Reports & Insights" });
  expect(link.getAttribute("href")).toBe("/app/insights");
});

test("new numbers are told one time, and the same ones are not told", async () => {
  const { answer } = await openPage({ summary: () => FEW });
  expect(told()).toEqual([expect.stringMatching(CHECKED)]);
  await comeBack();
  await waitFor(() => expect(told()).toEqual([]));
  expect(inMain().getAllByText(CHECKED)).toHaveLength(1); // in sight, but not told
  answer("summary", () => MANY);
  await comeBack();
  await waitFor(() => expect(told()).toEqual([CHANGED]));
});

// Guests

test("a guest gets one way to sign in, which leads back here, and no personal words", async () => {
  const { asked } = await openPage({ summary: () => MANY });
  expect(inMain().getAllByText(NOBODY)).toHaveLength(1);
  expect(inMain().getAllByRole("link", { name: "Sign in" })).toHaveLength(1);
  expect(inMain().getAllByRole("link", { name: "Create an account" })).toHaveLength(1);
  expect(words().replace(NOBODY, "")).not.toMatch(PERSONAL);
  expect(screen.queryByRole("region", { name: "Your recent routes" })).toBeNull();
  expect(asked("me")).toBe(1);
});

test.each([
  ["Sign in", "/sign-in"],
  ["Create an account", "/register"],
])("“%s” brings her back to this page", async (name, path) => {
  const { router, user } = await openPage();
  await user.click(inMain().getByRole("link", { name }));
  await waitFor(() => expect(router.state.location.pathname).toBe(path));
  expect(router.state.location.state).toEqual({ from: "/app" });
});

// Her trip

test("an open trip comes first, with its arrival in Peshawar time and the way to check in", async () => {
  await signedIn({ current_trip: TRIP });
  const trip = inMain().getByRole("heading", { level: 2, name: "Your trip to Saddar" });
  expect(inMain().getAllByRole("heading")[1]).toBe(trip);
  const box = within(trip.closest("section")!);
  expect(box.getByText("Arrival at 18:30")).toBeDefined();
  expect(box.getByText("in 25 minutes")).toBeDefined();
  expect(box.getByRole("link", { name: "Open Safety Check-in" }).getAttribute("href")).toBe("/app/check-in");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a trip for tomorrow says the day", async () => {
  await signedIn({ current_trip: { ...TRIP, expected_arrival: "2026-12-25T20:15:00Z" } });
  expect(inMain().getByText("Arrival at 01:15 tomorrow")).toBeDefined();
});

test("when the arrival time passes, the page says so by itself, one time and without a request", async () => {
  const { asked } = await signedIn({ current_trip: TRIP });
  const before = asked("summary");
  vi.setSystemTime(NOW + 32 * 60_000);
  const alert = await inMain().findByRole("alert", {}, { timeout: 7000 });
  expect(textOf(alert)).toContain("Your arrival time has passed");
  expect(textOf(alert)).toContain("SheRoute has told nobody.");
  expect(inMain().getByText("7 minutes late")).toBeDefined();
  expect(asked("summary")).toBe(before);
}, 10_000);

test("a trip that the server calls overdue is late, also when the clock of the phone is behind", async () => {
  await signedIn({ current_trip: { ...TRIP, status: "overdue", late: true } });
  expect(textOf(inMain().getByRole("alert"))).toContain("Your arrival time has passed");
});

const LATE = { ...TRIP, expected_arrival: "2026-12-25T12:30:00Z", status: "overdue" as const, late: true };
const IN_CHECK_IN = { id: TRIP.id, share_enabled: false, share_location: false, last_checkin_at: null };

/** She has seen her late trip in Safety Check-in, and comes back to this page a second later. */
async function comeFromCheckIn(then: Partial<Record<Name, Reply>> = {}) {
  const trip = () => ({ ...LATE, ...IN_CHECK_IN });
  const { answer, asked, router, user } = await signedIn({ current_trip: LATE }, { trip });
  vi.setSystemTime(NOW + 1000);
  await act(() => router.navigate("/app/check-in"));
  await screen.findByRole("heading", { name: /^Your trip to/ }, { timeout: 5000 });
  for (const [name, reply] of Object.entries(then)) answer(name as Name, reply);
  vi.setSystemTime(NOW + 2000);
  await act(() => router.navigate("/app"));
  await screen.findByRole("heading", { level: 1, name: "Command Center" });
  return { answer, asked, router, user };
}

/** Goes on to a page that knows of her trip only what Safety Check-in knew. */
async function goToSettings(router: Awaited<ReturnType<typeof comeFromCheckIn>>["router"]) {
  await act(() => router.navigate("/app/settings"));
  await waitFor(() => expect(inMain().queryByRole("heading", { name: "Command Center" })).toBeNull());
}
const PASSED = /arrival time.*has passed/;

test("a late trip that she has already seen in Check-in is said one time on this page", async () => {
  await comeFromCheckIn();
  expect(inMain().getAllByText(/arrival time.*has passed/)).toHaveLength(1);
});

test("without a network, what Check-in knew of her trip is still here", async () => {
  await comeFromCheckIn({ me: offline, summary: offline });
  await inMain().findByText("The newest numbers did not load");
  expect(inMain().getByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(inMain().getAllByText(/arrival time.*has passed/)).toHaveLength(1);
});

test("once this page knows that her late trip has ended, no other page says that it is late", async () => {
  const { router } = await comeFromCheckIn({ summary: () => herSummary() });
  await inMain().findByRole("heading", { name: "You have no open trip" });
  await goToSettings(router);
  expect(screen.queryByText(PASSED)).toBeNull();
});

test.each<[string, OpenTrip]>([
  ["a later arrival", { ...LATE, expected_arrival: "2026-12-25T14:30:00Z", status: "active", late: false }],
  ["another trip", { ...TRIP, id: "trip-2", destination_name: "Hayatabad" }],
])("%s from another device also reaches the other pages, which no more say that she is late", async (_, next) => {
  const { router } = await comeFromCheckIn({ summary: () => herSummary({ current_trip: next }) });
  await waitFor(() => expect(inMain().queryByText(PASSED)).toBeNull());
  expect(inMain().getByRole("heading", { name: `Your trip to ${next.destination_name}` })).toBeDefined();
  await goToSettings(router);
  expect(screen.queryByText(PASSED)).toBeNull();
});

test("another trip to the same place does not give its time to the last one in Check-in", async () => {
  const next = { ...TRIP, id: "trip-2", expected_arrival: "2026-12-25T14:30:00Z" };
  let finish!: (trip: object) => void;
  const { router } = await comeFromCheckIn({
    summary: () => herSummary({ current_trip: next }),
    trip: () => new Promise((resolve) => (finish = resolve)),
  });
  expect(await inMain().findByText("Arrival at 19:30")).toBeDefined();
  await act(() => router.navigate("/app/check-in"));
  await inMain().findByRole("heading", { name: "Your trip to Saddar" });
  expect(words()).not.toContain("19:30"); // the last trip, with its own time, link and contact
  await act(async () => finish({ ...next, ...IN_CHECK_IN, id: next.id }));
  expect(await inMain().findByText(/19:30/)).toBeDefined();
});

test.each<[string, OpenTrip, number, number]>([
  ["the server calls late is late", { ...TRIP, status: "overdue", late: true }, 0, 1],
  ["got another hour is not late", { ...TRIP, expected_arrival: "2026-12-25T14:30:00Z" }, 30, 0],
])("a trip that %s on the other pages too", async (_, next, minutes, lines) => {
  const trip = () => ({ ...TRIP, ...IN_CHECK_IN });
  const { answer, router } = await signedIn({ current_trip: TRIP }, { trip });
  vi.setSystemTime(NOW + 1000);
  await act(() => router.navigate("/app/check-in"));
  await screen.findByRole("heading", { name: /^Your trip to/ }, { timeout: 5000 });
  answer("summary", () => herSummary({ current_trip: next }));
  vi.setSystemTime(NOW + 2000);
  await act(() => router.navigate("/app"));
  await (lines ? inMain().findByRole("alert") : inMain().findByText("Arrival at 19:30"));
  vi.setSystemTime(NOW + minutes * 60_000 + 3000);
  await goToSettings(router);
  expect(screen.queryAllByText(PASSED)).toHaveLength(lines);
});

test.each<[string, OpenTrip | null, string]>([
  ["has ended", null, "You have no open trip"],
  ["is another one", { ...TRIP, id: "trip-2", destination_name: "Hayatabad" }, "Your trip to Hayatabad"],
])("a press on “Stop sharing” still counts when this page hears that the trip %s", async (_, next, name) => {
  const { answer, router } = await signedIn({ current_trip: TRIP }, { trip: () => ({ ...TRIP, ...IN_CHECK_IN }) });
  vi.setSystemTime(NOW + 1000);
  await act(() => router.navigate("/app/check-in"));
  await screen.findByRole("heading", { name: /^Your trip to/ }, { timeout: 5000 });
  keepPress(IN_CHECK_IN.id, "stop");
  answer("summary", () => herSummary({ current_trip: next }));
  vi.setSystemTime(NOW + 2000);
  await act(() => router.navigate("/app"));
  await inMain().findByRole("heading", { name });
  expect(readPress(IN_CHECK_IN.id)).toBe("stop"); // the answer can be about the next person at this browser
});

/** She looked at Safety Check-in three hours ago, and opens this page for the first time while the summary fails. */
async function openAfterCheckIn(trip: object | null) {
  const server = stubServer({ me: amina, summary: broken, trip: () => Response.json(trip) });
  const app = renderApp("/app/check-in");
  await screen.findByRole("heading", { name: trip ? /^Your trip to/ : "Start a trip" }, { timeout: 5000 });
  vi.setSystemTime(NOW + 3 * 60 * 60_000);
  await act(() => app.router.navigate("/app"));
  return { ...server, ...app, alert: await inMain().findByRole("alert", {}, { timeout: 5000 }) };
}

test("“no trip” from hours ago is no answer when this page could not look", async () => {
  const { alert, answer, user } = await openAfterCheckIn(null);
  expect(textOf(alert)).toContain("Your trip and the numbers did not load");
  expect(inMain().getByRole("heading", { name: "We could not look for an open trip" })).toBeDefined();
  expect(words()).not.toMatch(/no open trip/i);
  answer("summary", never);
  await user.click(inMain().getByRole("button", { name: "Try again" }));
  expect(told()).toEqual([LOADING]);
  expect(words()).not.toMatch(/no open trip/i); // nor while it looks again
});

test("“no trip” from hours ago is no answer while this page still looks", async () => {
  stubServer({ me: amina, summary: never, trip: () => Response.json(null) });
  const { router } = renderApp("/app/check-in");
  await screen.findByRole("heading", { name: "Start a trip" }, { timeout: 5000 });
  vi.setSystemTime(NOW + 3 * 60 * 60_000);
  await act(() => router.navigate("/app"));
  await waitFor(() => expect(told()).toEqual([LOADING]));
  expect(words()).not.toMatch(/no open trip/i);
});

test("a trip from hours ago is shown with its time, and the title does not say that it did not load", async () => {
  const { alert } = await openAfterCheckIn({ ...TRIP, ...IN_CHECK_IN, expected_arrival: "2026-12-25T17:00:00Z" });
  expect(inMain().getByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(textOf(alert)).toMatch(/^The numbers did not load ?Your trip is shown as it was at 18:05, so it may be/);
});

test("without an open trip she gets the way to start one", async () => {
  await signedIn();
  expect(inMain().getByRole("heading", { level: 2, name: "You have no open trip" })).toBeDefined();
  expect(inMain().getByRole("link", { name: "Start a trip" }).getAttribute("href")).toBe("/app/check-in");
  expect(inMain().queryByText(NOBODY)).toBeNull();
});

test("a trip that ends in another tab is gone when she comes back, and that is told one time", async () => {
  const { answer } = await signedIn({ current_trip: TRIP });
  const link = inMain().getByRole("link", { name: "Open Safety Check-in" });
  link.focus();
  answer("summary", () => herSummary());
  await comeBack();
  expect(await inMain().findByRole("heading", { name: "You have no open trip" })).toBeDefined();
  await waitFor(() => expect(told()).toEqual(["Your trip to Saddar is no longer open."]));
  expect(screen.queryByRole("heading", { name: "Your trip to Saddar" })).toBeNull();
  expect(document.activeElement).toBe(link);
  expect(textOf(link)).toBe("Start a trip");
});

const STARTED = "A trip to Saddar was started in another tab or on another device.";
test.each<[string, OpenTrip | null, OpenTrip, string]>([
  ["starts", null, TRIP, STARTED],
  ["starts to the same place as the last one", TRIP, { ...TRIP, id: "trip-2" }, STARTED],
  ["gets another time", TRIP, { ...TRIP, expected_arrival: "2026-12-25T13:45:00Z" }, "Your arrival time is now 18:45."],
])("a trip that %s in another tab is told one time", async (_, before, after, text) => {
  const { answer } = await signedIn({ current_trip: before });
  answer("summary", () => herSummary({ current_trip: after }));
  await comeBack();
  await waitFor(() => expect(told()).toEqual([text]));
  await comeBack();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(told()).toEqual([text]); // the same element with the same words, so it is not read out again
});

test("a trip that she ended in Check-in does not come back for a moment on this page", async () => {
  const full = { ...TRIP, ...IN_CHECK_IN };
  const { answer, router, user } = await signedIn({ current_trip: TRIP }, { trip: () => full, complete: () => full });
  vi.setSystemTime(NOW + 1000);
  await act(() => router.navigate("/app/check-in"));
  await user.click(await screen.findByRole("button", { name: "I've arrived" }, { timeout: 5000 }));
  await screen.findByRole("heading", { name: "Start a trip" });
  answer("summary", never);
  await act(() => router.navigate("/app"));
  expect(await inMain().findByRole("heading", { name: "You have no open trip" })).toBeDefined();
  expect(screen.queryByRole("heading", { name: "Your trip to Saddar" })).toBeNull();
});

// Who is signed in

test("after a change of account, nothing of the person before is there, not even for a moment", async () => {
  const { answer } = await signedIn({ current_trip: TRIP, recent_routes: ROUTES });
  expect(inMain().getByText("Your 2 saved comparisons gave 5 route options.")).toBeDefined();
  answer("me", bushra);
  answer("summary", never);
  await comeBack(2);
  await screen.findByRole("link", { name: "Signed in as Bushra" });
  await waitFor(() => expect(words()).not.toMatch(/Saddar|City Hospital/));
  expect(words()).not.toMatch(/saved comparison|no open trip/);
  expect(told()).toEqual([LOADING]);
});

/** The answer for Bushra, who signed in with the same browser a moment ago. */
const bushras = (hers: Partial<HerSummary> = {}) => herSummary({ account_id: BUSHRA.id, ...hers });
const HER_TRIP = { ...TRIP, id: "trip-2", destination_name: "Hayatabad" };
const HER_ROUTES = [{ ...ROUTES[0]!, origin_name: "Hayatabad" }];

test("nothing of a person who signed in a moment ago stands under the name of the one before", async () => {
  let tell!: (account: object) => void;
  const { answer, asked } = await signedIn({ current_trip: TRIP, recent_routes: ROUTES });
  answer("me", () => new Promise((resolve) => (tell = resolve)));
  answer("summary", () => bushras({ current_trip: HER_TRIP, recent_routes: HER_ROUTES }));
  await comeBack(); // within the minute
  await waitFor(() => expect(asked("me")).toBe(3));
  expect(screen.getByRole("link", { name: "Signed in as Amina" })).toBeDefined();
  expect(words()).not.toMatch(/Hayatabad|Saddar|saved comparison|no open trip|no longer open|Sign in/);
  expect(told()).toEqual([]);

  await act(async () => tell(BUSHRA));
  await screen.findByRole("link", { name: "Signed in as Bushra" });
  expect(await inMain().findByRole("heading", { name: "Your trip to Hayatabad" })).toBeDefined();
  expect(words()).not.toMatch(/started in another tab|no longer open/);
});

test("that the second person has no trip does not end the trip of the first one, here or in Check-in", async () => {
  const { asked, router } = await comeFromCheckIn({ me: never, summary: () => bushras() });
  await waitFor(() => expect(asked("me")).toBe(2));
  expect(words()).not.toMatch(/no longer open|no open trip/);
  await goToSettings(router);
  expect(screen.getByText(PASSED)).toBeDefined();
});

test("an answer for someone else does not bring back what Check-in knew before the trip started", async () => {
  const { answer, asked, router } = await signedIn();
  vi.setSystemTime(NOW + 1000);
  await act(() => router.navigate("/app/check-in"));
  await screen.findByRole("heading", { name: "Start a trip" }, { timeout: 5000 });
  answer("summary", () => herSummary({ current_trip: TRIP })); // started on another device
  vi.setSystemTime(NOW + 2000);
  await act(() => router.navigate("/app"));
  await inMain().findByRole("heading", { name: "Your trip to Saddar" });
  answer("me", never);
  answer("summary", () => bushras());
  await comeBack();
  await waitFor(() => expect(asked("me")).toBe(3));
  expect(words()).not.toMatch(/no longer open|no open trip/);
});

test("a check of the account that began before the other person signed in is asked again", async () => {
  const { answer, asked } = await signedIn({ current_trip: TRIP });
  answer("me", () => (asked("me") === 2 ? new Promise(() => {}) : BUSHRA));
  answer("summary", () => bushras({ current_trip: HER_TRIP }));
  await comeBack();
  await screen.findByRole("link", { name: "Signed in as Bushra" });
  expect(await inMain().findByRole("heading", { name: "Your trip to Hayatabad" })).toBeDefined();
});

test("after “Sign out” without a reply, nothing of hers is left on this page", async () => {
  const { answer, router, user } = await signedIn({ current_trip: TRIP, recent_routes: ROUTES });
  await goToSettings(router);
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByText(/you may already be signed out/);
  answer("summary", offline);
  await act(() => router.navigate("/app"));
  await inMain().findByRole("alert");
  expect(words()).not.toMatch(/Saddar|City Hospital|saved comparison/);
});

test("when the account cannot be checked after an answer for someone else, she can check again", async () => {
  const { answer, user } = await signedIn({ current_trip: TRIP });
  answer("me", offline);
  answer("summary", () => bushras({ current_trip: HER_TRIP }));
  await comeBack();
  expect(await inMain().findByRole("heading", { name: "We could not check your account" })).toBeDefined();
  expect(words()).not.toMatch(/Hayatabad|Saddar/);
  answer("me", bushra);
  await user.click(inMain().getByRole("button", { name: "Try again" }));
  expect(await inMain().findByRole("heading", { name: "Your trip to Hayatabad" })).toBeDefined();
});

test("when the first person is back before the account is checked, her trip comes back by itself", async () => {
  const { answer, asked } = await signedIn({ current_trip: TRIP });
  answer("summary", () => (asked("summary") === 2 ? bushras() : herSummary({ current_trip: TRIP })));
  await comeBack();
  await waitFor(() => expect(asked("summary")).toBe(3));
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(told()).toEqual([]);
});

test("a check that fails is also said when only the answer for someone else made the page ask", async () => {
  const summary = () => bushras({ current_trip: HER_TRIP });
  const { answer, asked, user } = await comeFromCheckIn({ me: broken, summary }); // within the minute
  expect(await inMain().findByRole("heading", { name: "We could not check your account" })).toBeDefined();
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(asked("me")).toBe(3); // one more time after the failure, and then it waits for her
  expect(words()).not.toMatch(/Hayatabad|Saddar|no open trip/);

  answer("me", bushra);
  await user.click(inMain().getByRole("button", { name: "Try again" }));
  expect(await inMain().findByRole("heading", { name: "Your trip to Hayatabad" })).toBeDefined();
});

test("when the account that could not be checked is still hers, her trip comes back", async () => {
  const summary = () => bushras({ current_trip: HER_TRIP });
  const { answer, asked, user } = await comeFromCheckIn({ me: broken, summary });
  const tryAgain = await inMain().findByRole("button", { name: "Try again" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  const before = asked("me");
  answer("me", amina);
  answer("summary", () => herSummary({ current_trip: TRIP }));
  await user.click(tryAgain);
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(asked("me")).toBe(before + 1); // one press is one question
});

test("a check of the account that fails after she has left does not clear a password that she has typed", async () => {
  const waiting: (() => void)[] = [];
  const me: Reply = () => new Promise((_, reject) => waiting.push(() => reject(new TypeError("Failed to fetch"))));
  const { asked, router, user } = await comeFromCheckIn({ me, summary: () => bushras() }); // within the minute
  await waitFor(() => expect(asked("me")).toBe(2));
  await goToSettings(router);
  await waitFor(() => expect(asked("me")).toBe(3)); // the check goes on
  const field = await screen.findByLabelText<HTMLInputElement>("Current password");
  await user.type(field, "a long secret");
  await act(async () => waiting.forEach((fail) => fail()));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(asked("me")).toBe(3);
  expect(field.isConnected).toBe(true);
  expect(field.value).toBe("a long secret");
});

test("a check of the account that finds another person after she has left changes the account", async () => {
  const { answer, asked, router } = await comeFromCheckIn({ me: never, summary: () => bushras() });
  await waitFor(() => expect(asked("me")).toBe(2));
  answer("me", bushra);
  await goToSettings(router);
  expect(await screen.findByRole("link", { name: "Signed in as Bushra" })).toBeDefined();
  expect(words()).not.toMatch(/Amina|Saddar/);
});

test("when an answer fits again during the check of the account, that check goes on and there is no other one", async () => {
  const { answer, asked, router } = await signedIn({ current_trip: TRIP });
  answer("me", never);
  answer("summary", () => bushras());
  await comeBack();
  await waitFor(() => expect(asked("me")).toBe(3)); // the second one was for the return to the tab
  answer("summary", () => herSummary({ current_trip: TRIP }));
  await comeBack();
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(asked("me")).toBe(3);
  // It can still fail, so leaving the page stops it and lets one go on that keeps a failure to itself.
  await goToSettings(router);
  await waitFor(() => expect(asked("me")).toBe(4));
});

test("answers that never fit do not make the page ask without end", async () => {
  const { answer, asked } = await signedIn({ current_trip: TRIP });
  answer("summary", () => {
    vi.setSystemTime(Date.now() + 1000); // each answer is newer than the one before
    return bushras();
  });
  await comeBack();
  await waitFor(() => expect(asked("summary")).toBe(3));
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect([asked("summary"), asked("me")]).toEqual([3, 3]); // one of them because she came back to the tab
});

test("when the session has ended, the trip goes away and the page asks who is there", async () => {
  const { answer, asked } = await signedIn({ current_trip: TRIP, recent_routes: ROUTES });
  answer("me", guest);
  answer("summary", () => MANY);
  await comeBack();
  expect(await inMain().findByText(NOBODY)).toBeDefined();
  expect(words().replace(NOBODY, "")).not.toMatch(PERSONAL);
  expect(words()).not.toContain("Saddar");
  expect(inMain().getByText(/If you have an open trip, it goes on/)).toBeDefined();
  await screen.findAllByRole("link", { name: "Sign in" });
  expect(asked("me")).toBe(2);
});

test("a personal answer for someone who is a guest here shows nothing personal until the page knows her", async () => {
  let tell!: (account: object) => void;
  const { answer } = await openPage({ summary: () => MANY });
  answer("me", () => new Promise((resolve) => (tell = resolve)));
  answer("summary", () => herSummary({ current_trip: TRIP, recent_routes: ROUTES }));
  await comeBack();
  await waitFor(() => expect(tell).toBeDefined());
  expect(words().replace(NOBODY, "")).not.toMatch(PERSONAL);
  expect(words()).not.toContain("Saddar");
  await act(async () => tell(ACCOUNT));
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
});

test("when the account cannot be checked, the public parts stay and she can check again", async () => {
  const { answer, user } = await openPage({
    me: broken,
    summary: () => herSummary({ current_trip: TRIP, recent_routes: ROUTES }),
  });
  expect(region("Peshawar in public data").getByText("The API counts 36 reports.")).toBeDefined();
  expect(words()).not.toMatch(PERSONAL);
  expect(inMain().getByText(/This does not mean that you are signed out/)).toBeDefined();
  expect(inMain().queryByText(NOBODY)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();

  answer("me", amina);
  await user.click(inMain().getByRole("button", { name: "Try again" }));
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
});

test("a check of the account that fails later takes nothing away", async () => {
  const { answer } = await signedIn({ current_trip: TRIP });
  answer("me", offline);
  await comeBack(2);
  await screen.findByRole("button", { name: "Account not loaded. Try again" });
  expect(inMain().getByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
});

// Her routes

test("recent routes say what was compared, and are plain words without a link that does half", async () => {
  await signedIn({ recent_routes: ROUTES });
  const routes = region("Your recent routes");
  const list = routes.getAllByRole("listitem");
  expect(list.map(textOf)).toEqual([
    "From Saddar to یونیورسٹی ٹاؤن Walk, Infrastructure. 3 route options. Compared at 19:10 yesterday.",
    "From a point without a name to City Hospital Drive, Shortest. 1 route option. Compared at 15:00.",
  ]);
  expect(within(list[0]!).queryByRole("link")).toBeNull();
  expect(within(list[0]!).queryByRole("button")).toBeNull();
  expect(routes.getByText(/not the routes themselves/)).toBeDefined();
  expect(routes.getByRole("link", { name: "Open SafeRoute" }).getAttribute("href")).toBe("/app/route");
});

test.each([
  ["off", null, "The API says that route history is off.", "Open Settings & Privacy", "/app/settings"],
  ["on and empty", [], "The API says that nothing is saved.", "Open SafeRoute", "/app/route"],
])("with route history %s, the words of the API say so", async (_, recent_routes, text, name, href) => {
  await signedIn({ recent_routes });
  const routes = region("Your recent routes");
  expect(routes.getByText(text)).toBeDefined();
  expect(routes.getByText("The API says why route_options is here.")).toBeDefined();
  expect(routes.queryByRole("listitem")).toBeNull();
  expect(routes.getByRole("link", { name }).getAttribute("href")).toBe(href);
});

// When something fails

test.each<[string, Reply, string]>([
  ["the server fails", broken, "Something went wrong on our side."],
  ["the server is busy", busy, "SheRoute is busy with other maps."],
])("when %s, the map and the ways stay, and she can try again", async (_, reply, reason) => {
  const { answer, user } = await open({ me: amina, summary: reply, incidents: () => incidents() });
  const alert = await inMain().findByRole("alert");
  expect(textOf(alert)).toBe(`Your trip and the numbers did not load${reason}`);
  expect(told()).toHaveLength(1);
  expect(words()).not.toMatch(/no open trip|not available/i);
  expect(inMain().getByText(/An open trip goes on/)).toBeDefined();
  expect(inMain().getByRole("navigation", { name: "Where to next?" })).toBeDefined();
  expect(await region("Map").findByText(/The API counts the reports\./)).toBeDefined();
  expect(screen.queryByRole("region", { name: "What people reported" })).toBeNull();

  let finish!: (reply: object) => void;
  answer("summary", () => new Promise((resolve) => (finish = resolve)));
  await user.click(inMain().getByRole("button", { name: "Try again" }));
  const heading = screen.getByRole("heading", { level: 1 });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(told()).toEqual([LOADING]);
  await act(async () => finish(herSummary({ current_trip: TRIP })));
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(told()).toEqual([expect.stringMatching(CHECKED)]);
  expect(document.activeElement).toBe(heading);
});

describe.each<[string, Partial<Record<Name, Reply>>, string, string]>([
  ["the numbers", { summary: broken }, "summary", "Command Center"],
  ["the account", { me: broken }, "me", "Command Center"],
  ["the map", { incidents: broken }, "incidents", "Map"],
])("when %s did not load", (_, answers, name, heading) => {
  test.each(WAYS_TO_LOAD_AGAIN)("the focus goes to the heading above it when %s", async (_, loadAgain) => {
    const { answer } = await open(answers);
    const again = await inMain().findByRole("button", { name: "Try again" });
    answer(name as Name, never);
    await loadAgain(again);
    await waitFor(() => expect(textOf(document.activeElement!)).toBe(heading));
    expect(again.isConnected).toBe(false);
  });
});

test("with no connection there is one alert, and one press asks for everything again", async () => {
  const nothing = { me: offline, summary: offline, incidents: offline, hotspots: offline, facilities: offline };
  const { answer, user } = await open(nothing);
  const alert = await inMain().findByRole("alert");
  expect(textOf(alert)).toMatch(/^The numbers did not load ?We could not reach SheRoute\./);
  expect(inMain().getAllByRole("alert")).toHaveLength(1);
  expect(inMain().getByText(/This does not mean that you are signed out/)).toBeDefined();
  expect(words()).not.toMatch(/no local reports|not available/i);

  answer("me", amina);
  answer("summary", () => herSummary({ current_trip: TRIP }));
  answer("incidents", () => incidents());
  answer("hotspots", () => hotspots(GROUPS));
  answer("facilities", () => FACILITIES);
  await user.click(within(alert.parentElement!).getByRole("button", { name: "Try again" }));
  expect(await inMain().findByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(await region("Map").findByText(/The API counts the reports\./)).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(region("Map").queryByText(/did not load/)).toBeNull();
});

test("when the newest numbers do not arrive, the page keeps the old ones and says from when they are", async () => {
  const { answer } = await signedIn({ current_trip: TRIP });
  answer("summary", offline);
  await comeBack(3);
  const alert = await inMain().findByRole("alert");
  expect(textOf(alert)).toMatch(/^The newest numbers did not load ?This page shows what it had at 18:05\./);
  expect(told()).toHaveLength(1);
  expect(inMain().getByRole("heading", { name: "Your trip to Saddar" })).toBeDefined();
  expect(inMain().getByText("in 21 minutes")).toBeDefined();
  expect(region("Peshawar in public data").getByText("The API counts 36 reports.")).toBeDefined();
});

test("while the API still looks for hotspots, the page asks again every 5 seconds, but not without end", async () => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  const looking = guestSummary(36, MONTHS, LOOKING);
  const { asked } = await openPage({ summary: () => looking });
  expect(region("Peshawar in public data").getByText("The API is still looking for hotspots.")).toBeDefined();
  expect(asked("summary")).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(5_100));
  expect(asked("summary")).toBe(2);
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  expect(asked("summary")).toBe(7);
  expect(told()).toEqual([]); // the same numbers each time
});

test("once the hotspots are there, the page tells it and asks no more", async () => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  const { answer, asked } = await openPage({ summary: () => guestSummary(36, MONTHS, LOOKING) });
  answer("summary", () => MANY);
  await act(() => vi.advanceTimersByTimeAsync(5_100));
  expect(region("Peshawar in public data").getByText("The API found 2 hotspots.")).toBeDefined();
  expect(told()).toEqual([CHANGED]);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(asked("summary")).toBe(2);
});

test("with too few reports for hotspots, the page does not ask again", async () => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  const { asked } = await openPage({ summary: () => guestSummary(29, [], NO_HOTSPOTS) });
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(asked("summary")).toBe(1);
});

// The map

const CITY = "Map of the public reports in Peshawar";
const theMap = () => screen.findByRole("region", { name: CITY }, { timeout: 5000 });
const pressMap = (map: HTMLElement) => fireEvent.click(map, { clientX: 200, clientY: 150 });

test("the map shows the reports and the groups, and words beside it say the same", async () => {
  await openPage({ summary: () => MANY, incidents: () => incidents(), hotspots: () => hotspots(GROUPS) });
  const map = within(await theMap());
  expect((await map.findAllByRole("button", { name: /^\d reports? in a square/ })).length).toBe(2);
  expect((await map.findAllByRole("button", { name: /^Group A/ })).length).toBeGreaterThan(0);
  const section = region("Map");
  expect(section.getByText(/The API counts the reports\./)).toBeDefined();
  expect(section.getByText(/^2 groups of reports\./)).toBeDefined();
  expect(section.getByText("On the map, each group has a letter.")).toBeDefined();
  expect(section.queryByText("The API explains the groups.")).toBeNull(); // it stands under the numbers
  expect(section.getByText(PATTERN)).toBeDefined();
  expect(section.getByText(/An empty part of the map does not mean lower risk\./)).toBeDefined();
  expect(section.getByRole("link", { name: "Open the Safety Map" }).getAttribute("href")).toBe("/app/map");
  expect(section.queryByRole("combobox")).toBeNull(); // the filters are on the Safety Map
});

test("a map without groups says why in the words of the API", async () => {
  await openPage({ summary: () => FEW, incidents: () => incidents() });
  await theMap();
  const section = region("Map");
  expect(await section.findByText(/The API has too few reports to look\./)).toBeDefined();
  expect(section.queryByText(PATTERN)).toBeNull();
});

test.each<[string, Reply]>([
  ["groups", () => hotspots(GROUPS)],
  ["no groups", () => hotspots()],
])("when the numbers did not load, a map with %s has the remark about the search itself", async (_, reply) => {
  await open({ summary: broken, incidents: () => incidents(), hotspots: reply });
  await inMain().findByRole("alert");
  expect(await region("Map").findByText("The API explains the groups.")).toBeDefined(); // what it can miss
});

test("while the numbers load, the groups on the map already have the whole remark, and later it is there once", async () => {
  let finish!: (reply: object) => void;
  await open({
    summary: () => new Promise((resolve) => (finish = resolve)),
    incidents: () => incidents(),
    hotspots: () => hotspots(GROUPS),
  });
  const section = region("Map");
  expect(await section.findByText(/^2 groups of reports\./)).toBeDefined();
  expect(section.getByText("The API explains the groups.")).toBeDefined();
  await act(async () => finish(MANY));
  await region("Peshawar in public data").findByText(/The API explains hotspots\./);
  expect(section.queryByText("The API explains the groups.")).toBeNull();
});

test("the map asks for no pictures before it comes near the screen, and is not told when it comes", async () => {
  let seen!: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(report: typeof seen) {
        seen = report;
      }
      observe() {}
      disconnect() {}
    },
  );
  await openPage({ summary: () => MANY, incidents: () => incidents(), hotspots: () => hotspots(GROUPS) });
  const section = region("Map");
  const toldHere = () => section.getAllByRole("status").map(textOf).filter((text) => text !== "");
  await waitFor(() => expect(toldHere()).toHaveLength(2));
  const before = toldHere();
  act(() => seen([{ isIntersecting: false }]));
  await act(() => new Promise((resolve) => setTimeout(resolve, 300))); // more than the file of the map needs
  expect(main().querySelector(".leaflet-container")).toBeNull();
  const place = section.getByRole("group", { name: /^The map loads when this part/ });
  expect(place.tabIndex).toBe(0); // or the Tab key would go past it
  expect(section.queryByText(/each group has a letter/)).toBeNull();

  act(() => seen([{ isIntersecting: true }]));
  await theMap();
  expect(place.tabIndex).toBe(-1);
  expect(section.queryByRole("group")).toBeNull(); // the section around it is called “Map” already
  expect(await section.findByText("On the map, each group has a letter.")).toBeDefined();
  expect(toldHere()).toEqual(before);
});

test("a press on the map gives a summary of the area, and she can take the place away", async () => {
  const { asked, calls, router, user } = await openPage();
  const map = await theMap();
  pressMap(map);
  const section = region("Map");
  expect(await section.findByRole("heading", { level: 3, name: "Within 1 km of the point you pressed" })).toBeDefined();
  expect(await section.findByText("The API found 2 medical places.")).toBeDefined();
  const [, init] = calls().find(([url]) => url === PATHS.area)!;
  expect(JSON.parse(String(init!.body))).toEqual({
    point: { lat: expect.closeTo(34, 1), lon: expect.closeTo(71.5, 1) },
    radius_m: 1000,
  });
  expect(router.state.location.search + router.state.location.hash).toBe(""); // the point is in no address

  const chosen = within(section.getByRole("status", { name: "Chosen on the map" }));
  await user.click(chosen.getByRole("button", { name: "Go to the summary" }));
  expect(textOf(document.activeElement!)).toBe("Within 1 km of the point you pressed");

  await user.click(section.getByRole("button", { name: "Remove this place" }));
  expect(section.queryByText("The API found 2 medical places.")).toBeNull();
  expect(textOf(document.activeElement!)).toBe("Look at one place");
  expect(asked("area")).toBe(1);
});

test("with the keyboard alone, the middle of the map gives the same summary", async () => {
  const { user } = await openPage();
  await theMap();
  const button = region("Map").getByRole("button", { name: "Use the middle of the map" });
  button.focus();
  await user.keyboard("{Enter}");
  expect(await region("Map").findByText("The API found 2 medical places.")).toBeDefined();
  expect(document.activeElement).toBe(button);
});

test("a press on a square shows its reports and asks nothing about the area", async () => {
  const { asked } = await openPage({ summary: () => FEW, incidents: () => incidents() });
  const map = within(await theMap());
  fireEvent.click(await map.findByRole("button", { name: /^2 reports in a square/ }));
  const chosen = region("Map").getByRole("status", { name: "Chosen on the map" });
  expect(textOf(chosen)).toMatch(/^2 reports in a square about \d+ m from City Hospital/);
  expect(asked("area")).toBe(0);
});

test("when the reports load again, the chosen square and the chosen group are those of now", async () => {
  const { answer } = await openPage({
    summary: () => MANY,
    incidents: () => incidents(REPORTS.slice(0, 2)),
    hotspots: () => hotspots(GROUPS),
  });
  const map = within(await theMap());
  const chosen = () => textOf(region("Map").getByRole("status", { name: "Chosen on the map" }));
  fireEvent.click((await map.findAllByRole("button", { name: /^1 report in a square about 400 m/ }))[0]!);
  expect(chosen()).toMatch(/^1 report in/);
  answer("incidents", () => incidents(REPORTS));
  await comeBack();
  const square = await map.findByRole("button", { name: /^2 reports in/ });
  expect(square.getAttribute("aria-pressed")).toBe("true");
  expect(chosen()).toMatch(/^2 reports in.*Something broken/);

  answer("incidents", () => incidents([REPORTS[1]!]));
  await comeBack();
  await waitFor(() => expect(map.queryByRole("button", { name: /^2 reports in/ })).toBeNull());
  expect(chosen()).toBe(
    "The reports loaded again, and now none is in the square that you chose. That does not mean lower risk.",
  );

  fireEvent.click(map.getAllByRole("button", { name: /^Group B/ })[0]!);
  answer("hotspots", () => hotspots([{ ...GROUPS[1]!, count: 30 }, GROUPS[0]!])); // now it has the first letter
  await comeBack();
  const [group] = await map.findAllByRole("button", { name: /^Group A.*: 30 reports/ });
  expect(group!.getAttribute("aria-pressed")).toBe("true");
  expect(chosen()).toMatch(/^Group A.*: 30 reports/);

  answer("hotspots", () => hotspots([GROUPS[0]!]));
  await comeBack();
  await waitFor(() => expect(map.queryByRole("button", { name: /: 30 reports/ })).toBeNull());
  expect(chosen()).toBe(
    "The reports loaded again, and the group that you chose has changed or is gone. That does not mean lower risk.",
  );
  expect(map.queryAllByRole("button", { pressed: true })).toEqual([]);
});

test("when only the groups fail, the reports stay on the map and she can ask for the rest", async () => {
  const { answer, user } = await openPage({ summary: () => MANY, incidents: () => incidents(), hotspots: busy });
  const map = within(await theMap());
  expect(await map.findByRole("button", { name: /^2 reports in a square/ })).toBeDefined();
  const section = region("Map");
  expect(section.getByText("Not on the map, because it did not load: groups of reports.")).toBeDefined();
  expect(section.getByText("SheRoute is busy with other maps.")).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(region("Peshawar in public data").getByText("The API found 2 hotspots.")).toBeDefined();

  answer("hotspots", () => hotspots(GROUPS));
  await user.click(section.getByRole("button", { name: "Try again" }));
  expect((await map.findAllByRole("button", { name: /^Group A/ })).length).toBeGreaterThan(0);
  expect(section.queryByText(/did not load/)).toBeNull();
});

test("when the newest groups do not load, the old ones stay and the map says from when they are", async () => {
  const { answer, user } = await openPage({
    summary: () => MANY,
    incidents: () => incidents(),
    hotspots: () => hotspots(GROUPS),
  });
  const map = within(await theMap());
  await map.findAllByRole("button", { name: /^Group A/ });
  const section = region("Map");
  expect(section.queryByText(/newest/)).toBeNull();

  answer("hotspots", busy);
  await comeBack(3);
  const alert = await section.findByRole("alert");
  expect(textOf(alert)).toMatch(
    /^The newest groups of reports did not load ?The map shows what it had at 18:05\. SheRoute is busy with other maps\.$/,
  );
  expect(section.getByText(/^2 groups of reports\./)).toBeDefined();
  expect(map.getAllByRole("button", { name: /^Group A/ }).length).toBeGreaterThan(0);

  const box = section.getByText(/^2 groups of reports\./).closest("[role=status]")!;
  let finish!: (reply: object) => void;
  answer("hotspots", () => new Promise((resolve) => (finish = resolve)));
  await user.click(section.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(box.textContent).toMatch(/^Loading the newest: groups of reports\.2 groups/));
  expect(section.queryByRole("alert")).toBeNull();
  expect(section.getAllByText(/loading the newest/i)).toHaveLength(1);
  await act(async () => finish(hotspots(GROUPS)));
  const news = await section.findByText("The newest have loaded: groups of reports.");
  expect(news.closest("[role=status]")!.textContent).toBe("The newest have loaded: groups of reports.");
  expect(box.isConnected).toBe(true); // a new element would not be told
});

test("when the newest reports and groups do not load, the map says it once, and one press asks for both", async () => {
  const { answer, asked, user } = await openPage({
    summary: () => MANY,
    incidents: () => incidents(),
    hotspots: () => hotspots(GROUPS),
  });
  await theMap();
  const section = region("Map");
  answer("incidents", offline);
  answer("hotspots", offline);
  await comeBack(3);
  await section.findByText("The newest reports and groups of reports did not load");
  expect(section.getAllByRole("alert")).toHaveLength(1);
  const before = [asked("incidents"), asked("hotspots")];

  answer("incidents", () => incidents());
  answer("hotspots", () => hotspots(GROUPS));
  await user.click(section.getByRole("button", { name: "Try again" }));
  expect(await section.findByText("The newest have loaded: reports, groups of reports.")).toBeDefined();
  expect([asked("incidents"), asked("hotspots")]).toEqual(before.map((times) => times + 1));
});

test.each([["reports first"], ["groups first"]])(
  "when the newest reports and groups fail and then arrive one after the other, it is told once: %s",
  async (order) => {
    const { answer, user } = await openPage({
      summary: () => MANY,
      incidents: () => incidents(),
      hotspots: () => hotspots(GROUPS),
    });
    await within(await theMap()).findAllByRole("button", { name: /^Group A/ });
    const section = region("Map");
    const said = listenIn(screen.getByRole("region", { name: "Map" }));
    /** Both wait for their answer, and get it in this order. */
    const wait = () => {
      const finish = { incidents: (_: object) => {}, hotspots: (_: object) => {} };
      answer("incidents", () => new Promise((resolve) => (finish.incidents = resolve)));
      answer("hotspots", () => new Promise((resolve) => (finish.hotspots = resolve)));
      return async (replies: { incidents: Reply; hotspots: Reply }) => {
        const names = ["incidents", "hotspots"] as const;
        for (const name of order === "reports first" ? names : names.toReversed()) {
          await act(async () => finish[name](await replies[name]()));
          await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
        }
      };
    };

    const fail = wait();
    await comeBack(3);
    await fail({ incidents: broken, hotspots: broken });
    await section.findByText("The newest reports and groups of reports did not load");
    expect(said.splice(0)).toEqual([expect.stringMatching(/^The newest reports and groups of reports did not load/)]);

    const arrive = wait();
    await user.click(section.getByRole("button", { name: "Try again" }));
    await arrive({ incidents: () => incidents(), hotspots: () => hotspots(GROUPS) });
    await section.findByText("The newest have loaded: reports, groups of reports.");
    expect(said.filter((words) => /have loaded/.test(words))).toEqual([
      "The newest have loaded: reports, groups of reports.",
    ]);
  },
);

test("what came is told also when the rest fails again, and not a second time with the rest", async () => {
  const { answer, user } = await openPage({
    summary: () => MANY,
    incidents: () => incidents(),
    hotspots: () => hotspots(GROUPS),
  });
  await within(await theMap()).findAllByRole("button", { name: /^Group A/ });
  const section = region("Map");
  answer("incidents", broken);
  answer("hotspots", broken);
  await comeBack(3);
  await section.findByText("The newest reports and groups of reports did not load");

  answer("incidents", () => incidents());
  await user.click(section.getByRole("button", { name: "Try again" }));
  await section.findByText("The newest groups of reports did not load");
  expect(section.getByText("The newest have loaded: reports.")).toBeDefined();

  answer("hotspots", () => hotspots(GROUPS));
  await user.click(section.getByRole("button", { name: "Try again" }));
  expect(await section.findByText("The newest have loaded: groups of reports.")).toBeDefined();
});

test("a map that has no reports says so in the words of the API, and one that waits does not", async () => {
  let finish!: (reply: object) => void;
  await openPage({ incidents: () => new Promise((resolve) => (finish = resolve)) });
  const section = region("Map");
  expect(section.getByText("Still loading: reports. Not on the map yet.")).toBeDefined();
  expect(section.queryByText(/The API has no reports/)).toBeNull();
  await act(async () => finish(incidents([], "The API has no reports for the map.")));
  expect(await section.findByText(/The API has no reports for the map\./)).toBeDefined();
  expect(section.queryByText(/Still loading/)).toBeNull();
});

test("the page asks for the public data, the UK model summary and who is there", async () => {
  const report = vi.spyOn(console, "error");
  const { calls } = await signedIn({ current_trip: TRIP, recent_routes: ROUTES });
  await theMap();
  const asked = new Set(calls().map(([url]) => url as string));
  const { facilities, hotspots: groups, incidents: reports, me, summary, study } = PATHS;
  expect([...asked].sort()).toEqual([facilities, groups, reports, me, summary, study].sort());
  expect(report).not.toHaveBeenCalled(); // TanStack Query warns about a query that cannot ask
});
