import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { Account } from "../../hooks/useMe";
import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { noteServerTime } from "../../services/clock";
import { ACCOUNT, renderApp, stubGeolocation, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";

// Stands in for the real page. Signing out and deleting the account both end with this call.
vi.mock("../Settings", async () => {
  const { useQueryClient } = await import("@tanstack/react-query");
  const { changeAccount } = await import("../../hooks/useMe");
  function Settings() {
    const client = useQueryClient();
    return (
      <>
        <h1>Settings</h1>
        <button onClick={() => changeAccount(client, null)}>Sign out</button>
      </>
    );
  }
  return { default: Settings };
});

type Trip = components["schemas"]["CurrentTripOut"];
type Contact = components["schemas"]["ContactOut"];

/** 18:05 on Friday 25 December in Leeds. */
const NOW = Date.parse("2026-12-25T18:05:00Z");
const utc = (time: number) => new Date(time).toISOString().replace(".000Z", "Z");
const inMinutes = (minutes: number) => utc(NOW + minutes * 60_000);

const BILAL: Account = { ...ACCOUNT, id: "account-2", email: "bilal@example.com", display_name: "Bilal" };
const SANA: Contact = { id: "contact-1", name: "Sana", phone: "+923012345678" };
const NO_PHONE: Contact = { id: "contact-2", name: "Hira", phone: null };
const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "صدر",
  name_en: "Saddar",
  name_ur: "صدر",
  lat: 53.802,
  lon: -1.51,
  near_area: "Cantonment",
  near_place: null,
};

const trip = (values: Partial<Trip> = {}): Trip => ({
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 53.802, lon: -1.51 },
  expected_arrival: inMinutes(25),
  status: "active",
  share_enabled: false,
  share_location: false,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: null,
  last_checkin_at: null,
  last_location: null,
  ...values,
});
const SHARED = { share_enabled: true, shared_since: inMinutes(-5) };
const WITH_POSITION = { ...SHARED, share_location: true };
const HERE = { lat: 53.81, lon: -1.50 };

const refuse = (status: number, code: string, message: string) => Response.json({ detail: { code, message } }, { status });
const signInRequired = () => refuse(401, "sign_in_required", "Please sign in first.");
const noNetwork = () => {
  throw new TypeError("Failed to fetch");
};
const brokenServer = () => refuse(500, "server_error", "Something broke.");
const linkNumber = (n: number) => `http://localhost:8010/t/secret-${n}`;

/** A small server with one trip for each account. Change its fields to change its next answers. */
function stubServer(values: { me?: Account | "guest" | "offline"; trip?: Trip | null; contacts?: Contact[]; alertService?: { email_configured: boolean; plain: string } } = {}) {
  let links = 0;
  const server = {
    me: ACCOUNT as Account | "guest" | "offline",
    trip: null as Trip | null,
    contacts: [] as Contact[],
    alertService: { email_configured: false, plain: "Email is not set up on this server." },
    /** What the server got, without the questions: ["/api/trips/checkin", { ... }]. */
    sent: [] as [string, unknown][],
    asked: [] as string[],
    /** Answers instead of the small server when it returns something. */
    instead: (_path: string, _body: unknown): Response | undefined | Promise<Response | undefined> => undefined,
    /** What happens to an answer after the server has done what was asked. */
    onTheWay: async (_path: string): Promise<Response | undefined> => undefined,
    headers: {} as Record<string, string>,
    ...values,
  };

  function answer(path: string, method: string, body: Record<string, any>): unknown {
    if (path === "/api/places/search") return [SADDAR];
    if (server.me === "guest") return signInRequired();
    if (path === "/api/auth/me") return server.me;
    if (server.me !== ACCOUNT) return path === "/api/contacts" ? [] : null;
    if (path === "/api/contacts") return server.contacts;
    if (path === "/api/trips/current") return server.trip;
    if (path === "/api/alert-service") return server.alertService;
    if (method === "GET") return [];
    const now = utc(Date.now());
    if (path === "/api/trips/start") {
      const { destination_name, destination, expected_arrival, share_location, notify_contact, contact_id } = body;
      server.trip = trip({ destination_name, destination, expected_arrival, share_location, notify_contact, contact_id });
      if (!body.share_enabled) return { ...server.trip, share_url: null };
    }
    if (!server.trip) return refuse(404, "not_found", "You have no open trip.");
    if (path === "/api/trips/share" && server.trip.share_enabled) {
      return refuse(409, "invalid_input", "This trip already has a link. To get a new one, stop sharing first.");
    }
    if (path === "/api/trips/start" || path === "/api/trips/share") {
      server.trip = { ...server.trip, share_enabled: true, share_location: body.share_location, shared_since: now };
      return { ...server.trip, share_url: linkNumber(++links) };
    }
    if (path === "/api/trips/checkin") {
      const { location, expected_arrival = server.trip.expected_arrival } = body;
      const last_location = location ? { ...location, at: now } : server.trip.last_location;
      server.trip = { ...server.trip, status: "active", expected_arrival, last_checkin_at: now, last_location };
    }
    if (path === "/api/trips/stop-sharing") {
      const off = { share_enabled: false, share_location: false, shared_since: null };
      server.trip = { ...server.trip, ...off, last_location: null };
    }
    if (path === "/api/trips/complete" || path === "/api/trips/cancel") {
      const ended = { ...server.trip, status: path.endsWith("cancel") ? "closed" : "completed" };
      server.trip = null;
      return ended;
    }
    return server.trip;
  }

  stubMe("guest"); // removes the stub after the test
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input, "http://test").pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method === "GET") server.asked.push(path);
    else server.sent.push([path, body]);
    const instead = await server.instead(path, body);
    if (server.me === "offline") noNetwork();
    const reply = instead ?? answer(path, init.method!, body ?? {});
    const changed = await server.onTheWay(path);
    if (changed) return changed;
    return reply instanceof Response ? reply : Response.json(reply, { headers: server.headers });
  });
  return server;
}

/**
 * The replies to `path` wait until the returned function is called. With `answer` they are that answer, now and later.
 * Without it, the small server answers.
 */
function hold(server: ReturnType<typeof stubServer>, path: string) {
  let release!: (answer?: () => Response) => void;
  const held = new Promise<(() => Response) | undefined>((resolve) => (release = resolve));
  server.instead = async (asked) => (asked === path ? (await held)?.() : undefined);
  return (answer?: () => Response) => act(async () => release(answer));
}

/** The server does what was asked at `path`. Its answer waits for the returned function, and then it is lost. */
function loseReply(server: ReturnType<typeof stubServer>, path: string, how: () => Response = noNetwork) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  server.onTheWay = async (asked) => {
    if (asked !== path) return undefined;
    await released;
    return how();
  };
  return () => act(async () => release());
}

/** The trip cannot be loaded again. Everything else gets an answer. */
const noReload = (path: string) => (path === "/api/trips/current" ? noNetwork() : undefined);

const LOST = [
  ["no network", noNetwork],
  ["a server error", brokenServer],
] as const;

const positionsIn = (sent: [string, unknown][]) =>
  sent.filter(([, body]) => (body as { location?: unknown } | undefined)?.location);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

type Page = ReturnType<typeof renderApp>;

async function openPage(values: Parameters<typeof stubServer>[0] = {}, options?: Parameters<typeof renderApp>[1]) {
  const server = stubServer(values);
  const app = renderApp("/app/check-in", options);
  await screen.findByRole("heading", { level: 1, name: "Safety Check-in" });
  return { ...app, server, ...tools(app) };
}

function tools({ router, user }: Pick<Page, "router" | "user">) {
  // The sign-in page has another layout, so this looks for the element each time.
  const main = () => within(screen.getByRole("main"));
  const press = (name: string | RegExp) => user.click(main().getByRole("button", { name }));
  const go = (path: string, state?: unknown) => act(() => router.navigate(path, { state }));
  return {
    main,
    press,
    go,
    text: () => screen.getByRole("main").textContent,
    typeTime: (time: string) => fireEvent.change(main().getByLabelText(/When do you expect to arrive/), { target: { value: time } }),
    tick: (name: RegExp) => user.click(main().getByRole("checkbox", { name })),
    async chooseSaddar() {
      await user.type(await main().findByRole("combobox", { name: "Where are you going?" }), "sadd");
      await user.click(await main().findByRole("option", { name: /Saddar/ }));
    },
  };
}

const SHARE = /^Share this trip with a link/;
const LOCATION = /^Share my location when I check in/;
const ALERT = /^Overdue alert/;

const form = () => screen.findByRole("heading", { name: "Start a trip" });
const activeTrip = () => screen.findByRole("heading", { name: "Your trip to Saddar" });

/** Time goes on, and she looks at the page again. */
async function later(minutes: number) {
  vi.setSystemTime(Date.now() + minutes * 60_000);
  await act(async () => void fireEvent(document, new Event("visibilitychange", { bubbles: true })));
}

/** Any request of the page can be the one that finds out that the session is over. */
const endSession = async (server: ReturnType<typeof stubServer>) => {
  server.me = "guest";
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
};

// Before the trip

test("everything that shares something is off, and the alert says that nobody is contacted", async () => {
  const { main } = await openPage();
  await form();
  for (const name of [SHARE, LOCATION, ALERT]) {
    expect(main().getByRole<HTMLInputElement>("checkbox", { name }).checked).toBe(false);
  }
  expect(main().getByText("Nobody is contacted.")).toBeDefined();
});

test("the page says that the reminder has no sound and is not there in another app", async () => {
  const says = /a text at the top of the page, without a sound\. You see it only while you look at SheRoute in this tab: not in another app, and not on a locked phone.*SheRoute is not an emergency service/;
  const { chooseSaddar, press, text, typeTime } = await openPage();
  await form();
  expect(text()).toMatch(says);
  // After a new load, no other page knows about the trip.
  expect(text()).toMatch(/When you load SheRoute again or sign in again, open this page first/);
  await chooseSaddar();
  typeTime("18:30");
  await press("Start trip");
  await activeTrip();
  expect(text()).toMatch(says);
});

test("a trip starts with what she filled in and nothing more", async () => {
  const { chooseSaddar, main, press, server, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  expect(main().getByText(/Arrival at 18:30 today, Friday 25 December\. That is in 25 minutes\./)).toBeDefined();
  await press("Start trip");
  expect(document.activeElement).toBe(await activeTrip());
  expect(server.sent).toEqual([
    [
      "/api/trips/start",
      {
        destination_name: "Saddar",
        destination: { lat: 53.802, lon: -1.51 },
        expected_arrival: "2026-12-25T18:30:00.000Z",
        share_enabled: false,
        share_location: false,
        notify_contact: false,
        contact_id: null,
      },
    ],
  ]);
});

test("an arrival after midnight is on the next day, and the page says so before and after the start", async () => {
  const { chooseSaddar, main, press, server, text, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("00:30");
  expect(main().getByText(/Arrival at 00:30 tomorrow, Saturday 26 December\. That is in 6 hours 25 minutes\./)).toBeDefined();
  await press("Start trip");
  await activeTrip();
  expect(server.sent[0]![1]).toMatchObject({ expected_arrival: "2026-12-26T00:30:00.000Z" });
  expect(text()).toContain("00:30 tomorrow, Saturday 26 December");
});

test("a time that passes while she fills in the form does not become tomorrow", async () => {
  const { chooseSaddar, main, press, server, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:10");
  await later(6);
  await press("Start trip");
  expect(server.sent).toEqual([]);
  expect(main().getByText(/18:10 has passed\. Choose a later time\./)).toBeDefined();
  expect(document.activeElement).toBe(main().getByLabelText(/When do you expect to arrive/));
});

test("what is missing is named, and the first missing field gets the focus", async () => {
  const { chooseSaddar, main, press, server } = await openPage();
  await form();
  await press("Start trip");
  expect(main().getByText(/Choose a place from the list first/)).toBeDefined();
  expect(main().getByText("Choose a time.")).toBeDefined();
  expect(document.activeElement).toBe(main().getByRole("combobox", { name: "Where are you going?" }));
  await chooseSaddar();
  expect(main().queryByText(/Choose a place from the list first/)).toBeNull();
  await press("Start trip");
  expect(document.activeElement).toBe(main().getByLabelText(/When do you expect to arrive/));
  expect(server.sent).toEqual([]);
});

test("a new text in the place field no longer means the place that she chose before", async () => {
  const { chooseSaddar, main, press, server, typeTime, user } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  await user.type(main().getByRole("combobox", { name: "Where are you going?" }), "x");
  await press("Start trip");
  expect(main().getByText(/Choose a place from the list first/)).toBeDefined();
  expect(server.sent).toEqual([]);
});

test("the location can only be shared on a link, and goes off together with it", async () => {
  const { chooseSaddar, main, press, server, tick, typeTime } = await openPage();
  await form();
  const location = main().getByRole<HTMLInputElement>("checkbox", { name: LOCATION });
  expect(location.disabled).toBe(true);
  await tick(SHARE);
  await tick(LOCATION);
  expect(location.checked).toBe(true);
  await tick(SHARE);
  expect(location.checked).toBe(false);
  await chooseSaddar();
  typeTime("18:30");
  await press("Start trip");
  await activeTrip();
  expect(server.sent[0]![1]).toMatchObject({ share_enabled: false, share_location: false });
});

test("the simulated alert needs a contact", async () => {
  const { chooseSaddar, main, press, server, tick, typeTime, user } = await openPage({ contacts: [SANA] });
  await chooseSaddar();
  typeTime("18:30");
  await tick(ALERT);
  await press("Start trip");
  const contact = main().getByRole("combobox", { name: /^Trusted contact/ });
  expect(document.activeElement).toBe(contact);
  expect(main().getByText(/Choose a contact, or turn the overdue alert off/)).toBeDefined();
  await user.selectOptions(contact, "Sana");
  expect(main().queryByText(/Choose a contact, or/)).toBeNull();
  await press("Start trip");
  await activeTrip();
  expect(server.sent[0]![1]).toMatchObject({ notify_contact: true, contact_id: "contact-1" });
});

test("without contacts there is a way to add one", async () => {
  const { main } = await openPage();
  await form();
  expect(main().getByRole("link", { name: /Add a contact in Settings/ }).getAttribute("href")).toBe("/app/settings");
});

test("contacts that do not load do not hold up the form", async () => {
  const server = stubServer({ contacts: [SANA] });
  server.instead = (path) => (path === "/api/contacts" ? refuse(500, "server_error", "Something broke.") : undefined);
  const app = renderApp("/app/check-in");
  const { chooseSaddar, main, press, typeTime } = tools(app);
  await screen.findByRole("heading", { name: "Start a trip" });
  await chooseSaddar();
  typeTime("18:30");
  expect(await main().findByText(/Your contacts did not load/)).toBeDefined();
  server.instead = () => undefined;
  await press("Load the contacts again");
  await app.user.selectOptions(await main().findByRole("combobox", { name: /^Trusted contact/ }), "Sana");
  await press("Start trip");
  await activeTrip();
  expect(server.sent[0]![1]).toMatchObject({ contact_id: "contact-1" });
});

test("a start that fails keeps everything that she filled in", async () => {
  const { chooseSaddar, main, press, server, tick, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  await tick(SHARE);
  server.instead = (path) =>
    path === "/api/trips/start" ? refuse(429, "rate_limited", "Too many tries in a short time.") : undefined;
  await press("Start trip");
  expect((await main().findByRole("alert")).textContent).toMatch(/^The trip did not start\. Too many tries/);
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Saddar");
  expect(main().getByRole<HTMLInputElement>("checkbox", { name: SHARE }).checked).toBe(true);
  server.instead = () => undefined;
  await press("Start trip");
  await activeTrip();
});

test.each(LOST)("a start with a lost reply (%s): she sees the trip, and that it has a link she cannot see", async (_, how) => {
  const { chooseSaddar, main, press, server, text, tick, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  await tick(SHARE);
  await tick(LOCATION);
  const lose = loseReply(server, "/api/trips/start", how);
  await press("Start trip");
  await lose();
  await activeTrip();
  expect(main().queryByRole("heading", { name: "Start a trip" })).toBeNull();
  expect(text()).toMatch(/Link made at 18:05/);
  expect(text()).toMatch(/or when the address got lost on a weak network/);
  expect(text()).toMatch(/Make a new link if you want to send one, or stop sharing/);
  expect(main().getByRole("button", { name: "Stop sharing" })).toBeDefined();
  expect(text()).not.toMatch(/did not start|You can start a trip to Saddar/);

  // What she filled in was for this trip. The next one starts with everything off.
  await press("I've arrived");
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("");
  expect(main().getByRole<HTMLInputElement>("checkbox", { name: SHARE }).checked).toBe(false);
});

test.each([
  ["with", true],
  ["without", false],
])("a start with a lost reply, %s a link, when nothing can be loaded: the page does not know", async (_, shares) => {
  const { chooseSaddar, main, press, server, text, tick, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  if (shares) await tick(SHARE);
  server.instead = noReload;
  const lose = loseReply(server, "/api/trips/start");
  await press("Start trip");
  await lose();
  const says = (await main().findByRole("alert")).textContent!;
  expect(says).toMatch(/^We do not know whether the trip started\. If it did, it shows up here in a moment\./);
  expect(/It can then have a link that you cannot see: make a new one or stop sharing\./.test(says)).toBe(shares);
  expect(text()).not.toMatch(/did not start/);
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Saddar");
});

test("a trip that is open already is shown instead of a second one", async () => {
  const { chooseSaddar, press, server, text, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  server.trip = trip({ destination_name: "Hayatabad" }); // started on her other phone
  server.instead = (path) => (path === "/api/trips/start" ? refuse(409, "trip_active", "You already have an open trip.") : undefined);
  await press("Start trip");
  await screen.findByRole("heading", { name: "Your trip to Hayatabad" });
  expect(text()).toMatch(/You already had an open trip, so no new one was started/);
});

// On the way

test("I'm OK saves a check-in, asks for no position and says that the arrival time stays", async () => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  expect(text()).toContain("No check-in yet");
  expect(text()).toMatch(/“I'm OK” does not change your arrival time/);
  const okButton = main().getByRole("button", { name: "I'm OK" });
  expect(document.getElementById(okButton.getAttribute("aria-describedby")!)!.textContent).toMatch(/nobody else sees/);
  expect(text()).toMatch(/It never shows your position or your check-ins/);
  await press("I'm OK");
  expect(await main().findByText("Your check-in is saved. Nobody else sees this check-in.")).toBeDefined();
  expect(text()).toContain("Last check-in at 18:05");
  expect(server.sent).toEqual([["/api/trips/checkin", {}]]);
  expect(browser.asked).not.toHaveBeenCalled();
});

test("Add 15 minutes moves the arrival time", async () => {
  const { press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  await press("Add 15 minutes");
  await waitFor(() => expect(text()).toContain("Arrival at 18:45 today"));
  expect(server.sent).toEqual([["/api/trips/checkin", { expected_arrival: "2026-12-25T18:45:00.000Z" }]]);
});

test("Add 15 minutes counts from now once she is late", async () => {
  const { press, server, text } = await openPage({ trip: trip({ expected_arrival: inMinutes(-50), status: "overdue" }) });
  await activeTrip();
  vi.setSystemTime(NOW + 20_000);
  await press("Add 15 minutes");
  await waitFor(() => expect(text()).toContain("Arrival at 18:21 today"));
  expect(server.sent[0]![1]).toEqual({ expected_arrival: "2026-12-25T18:21:00.000Z" });
  expect(text()).not.toContain("Your arrival time has passed");
});

test("I've arrived ends the trip and says what that means for the link", async () => {
  const { press, server } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  await press("I've arrived");
  await form();
  expect(document.activeElement!.textContent).toBe("Your trip to Saddar has ended. Its link no longer works.");
  expect(server.sent).toEqual([["/api/trips/complete", undefined]]);
});

test.each([
  ["I'm OK", /^Your check-in was not saved\. Too many tries/],
  ["Add 15 minutes", /^Your arrival time was not changed\. Too many tries/],
  ["I've arrived", /^Your trip did not end\. Too many tries/],
  ["Make a link", /^There is no new link\. Too many tries/],
])("%s that is refused says that nothing was done, and the trip stays", async (name, says) => {
  const { main, press, server } = await openPage({ trip: trip() });
  await activeTrip();
  server.instead = (path) =>
    path === "/api/trips/current" ? undefined : refuse(429, "rate_limited", "Too many tries in a short time.");
  await press(name);
  expect((await main().findByRole("alert")).textContent).toMatch(says);
  await activeTrip();
});

test.each(LOST)("Add 15 minutes with a lost reply (%s): the page does not know, and shows what the server has", async (_, how) => {
  const { main, press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/checkin", how);
  await press("Add 15 minutes");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether your arrival time was changed\. Look at the arrival above before you press again\./,
  );
  await waitFor(() => expect(text()).toContain("Arrival at 18:45 today"));
  expect(text()).not.toMatch(/was not changed/);
});

test.each(LOST)("I'm OK with a lost reply (%s): the page does not know, and shows what the server has", async (_, how) => {
  const { main, press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/checkin", how);
  await press("I'm OK");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether your check-in was saved\. Look at the last check-in above before you press again\./,
  );
  await waitFor(() => expect(text()).toContain("Last check-in at 18:05"));
  expect(text()).not.toMatch(/was not saved|check-in is saved/);
});

test.each(LOST)("I've arrived with a lost reply (%s): the page shows that the trip has ended", async (_, how) => {
  const { press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/complete", how);
  await press("I've arrived");
  await lose();
  await form();
  expect(text()).toContain("Your trip to Saddar has ended. Its link no longer works.");
  expect(text()).not.toMatch(/did not end/);
});

test("I've arrived with a lost reply, when nothing can be loaded: the page does not know, and she can press again", async () => {
  const { main, press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  server.instead = noReload;
  const lose = loseReply(server, "/api/trips/complete");
  await press("I've arrived");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether your trip ended\. If it is still here in a moment, press “I've arrived” again\./,
  );
  expect(text()).not.toMatch(/did not end/);
  server.onTheWay = async () => undefined;
  await press("I've arrived"); // the server says that there is no open trip
  await form();
  expect(text()).toContain("Your trip to Saddar has ended.");
});

test("a double press sends one request", async () => {
  const { chooseSaddar, main, server, typeTime, user } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  const started = hold(server, "/api/trips/start");
  await user.dblClick(main().getByRole("button", { name: "Start trip" }));
  await started();
  await activeTrip();
  const saved = hold(server, "/api/trips/checkin");
  await user.dblClick(main().getByRole("button", { name: "I'm OK" }));
  await saved();
  await main().findByText(/Your check-in is saved/);
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/start", "/api/trips/checkin"]);
});

test("a failure stays when another action works, until the same action is tried again", async () => {
  const { press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  const answered = hold(server, "/api/trips/checkin");
  await press("I'm OK");
  await answered(noNetwork);
  await waitFor(() => expect(text()).toMatch(/whether your check-in was saved/));
  server.instead = () => undefined;
  await press("Add 15 minutes");
  await waitFor(() => expect(text()).toMatch(/Your arrival time is now 18:45/));
  expect(text()).toMatch(/whether your check-in was saved/);
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(text()).not.toMatch(/whether your check-in was saved/);
});

test("a trip that ended somewhere else does not go away without a word", async () => {
  const { server, text } = await openPage({ trip: trip() });
  await activeTrip();
  server.trip = null;
  await later(2);
  await form();
  expect(text()).toMatch(/Your trip to Saddar is not open any more\. You ended it on another device, or it closed by itself 12 hours after the arrival time\./);
});

// Position

test("the position goes only with a check-in, after the check-in itself is saved", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  expect(browser.asked).not.toHaveBeenCalled();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved\. Adding your position to the link\./));
  expect(browser.asked).toHaveBeenCalledTimes(1);
  expect(text()).not.toMatch(/Nobody else sees this check-in/);
  expect(server.sent).toEqual([["/api/trips/checkin", {}]]); // the phone can take its time
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(text()).toMatch(/The link shows where you were at 18:05/));
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved, and your position is on the link/));
  expect(text()).not.toMatch(/Adding your position/);
  expect(server.sent[1]).toEqual(["/api/trips/checkin", { location: { lat: 53.81, lon: -1.50 } }]);

  // The next check-in never sends the position of this one.
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(2));
  expect(server.sent.slice(2)).toEqual([["/api/trips/checkin", {}]]);
});

test("without a position the check-in is saved, and she is told that the link has none", async () => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  act(() => browser.fail(1));
  expect(
    await main().findByText(
      "Your check-in is saved. Your position was not added to the link. Nobody else sees this check-in.",
    ),
  ).toBeDefined();
  expect(text()).not.toMatch(/Adding your position/);
  expect(server.sent).toHaveLength(1);
});

test("Add 15 minutes that fails while the phone looks for the position stays on the screen", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  server.instead = (path) => (path === "/api/trips/checkin" ? noNetwork() : undefined);
  await press("Add 15 minutes");
  await waitFor(() => expect(text()).toMatch(/whether your arrival time was changed/));
  server.instead = () => undefined;
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(text()).toMatch(/your position is on the link/));
  expect(text()).toMatch(/whether your arrival time was changed/);
});

test.each([
  ["the session has ended", "guest" as const, "before", /Your check-in was not saved/],
  ["there is no network", "offline" as const, "before", /We do not know whether your check-in was saved/],
  ["the session has ended", "guest" as const, "after", /Your check-in was not saved/],
])("when %s, a found position never makes a failed check-in look saved (%s, position %s the reply)", async (...values) => {
  const [, me, when, says] = values;
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  server.me = me;
  const reply = when === "before" ? hold(server, "/api/trips/checkin") : () => Promise.resolve();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  if (when === "before") expect(text()).not.toMatch(says);
  await act(async () => browser.answer(HERE));
  await reply();
  await waitFor(() => expect(text()).toMatch(says));
  expect(text()).not.toMatch(/Your check-in is saved/);
  expect(server.sent).toEqual([["/api/trips/checkin", {}]]);
});

test("a rough position is not sent, because the link would show it as an exact place", async () => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  await act(async () => browser.answer({ lat: 53.81, lon: -1.50 }, 3000));
  expect(await main().findByText(/Your position was not added to the link/)).toBeDefined();
  expect(text()).toMatch(/knows your position only to about 3 km/);
  expect(server.sent).toEqual([["/api/trips/checkin", {}]]);
});

test("11 minutes after a rough position, the page still says why it was not added, and names a button of its own", async () => {
  const browser = stubGeolocation();
  const { press, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  await act(async () => browser.answer({ lat: 53.81, lon: -1.50 }, 3400));
  const why = "Your device knows your position only to about 3.4 km. To try again, press “I'm OK” once more.";
  await waitFor(() => expect(text()).toContain(why));
  await later(11);
  expect(text()).toContain(why);
  expect(text()).not.toMatch(/Use my location/);
});

test.each(LOST)("after %s, the page does not know whether the position is on the link", async (_, answer) => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  server.instead = (path) => (path === "/api/trips/checkin" ? answer() : undefined);
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved, but we do not know whether your position is on the link/));
  expect(text()).not.toMatch(/Nobody else sees this check-in/);
  await press("I'm OK"); // fails as well, and that text was about the check-in before
  await waitFor(() => expect(text()).toMatch(/We do not know whether your check-in was saved/));
  expect(text()).not.toMatch(/Your check-in is saved/);
});

test.each([
  ["location_sharing_off", 422, "Location sharing is off for this trip, so nothing was saved."],
  ["rate_limited", 429, "Too many tries in a short time."],
  ["sign_in_required", 401, "Please sign in first."],
])("a clear no (%s) means that the position is not on the link", async (code, status, message) => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  server.instead = (path) => (path === "/api/trips/checkin" ? refuse(status, code, message) : undefined);
  await act(async () => browser.answer(HERE));
  expect(
    await main().findByText(
      "Your check-in is saved. Your position was not added to the link. Nobody else sees this check-in.",
    ),
  ).toBeDefined();
  expect(text()).not.toMatch(/do not know|nothing was saved/);
});

test("Stop sharing when the trip is not open any more: the link no longer works", async () => {
  const { press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.trip = null; // ended on her other phone
  server.instead = (path) => (path === "/api/trips/current" ? noNetwork() : undefined);
  await press("Stop sharing");
  await form();
  expect(text()).toMatch(/Your trip to Saddar is not open any more\..*Its link no longer works/);
  expect(text()).not.toMatch(/may still work/);
});

test("without a reply, the page does not say that a position or a link is gone", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  server.instead = () => {
    throw new TypeError("Failed to fetch"); // the server can have got it all the same
  };
  await act(async () => browser.answer({ lat: 53.81, lon: -1.50 }));
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved, but we do not know whether your position is on the link/));
  await press("Stop sharing");
  await waitFor(() => expect(text()).toMatch(/We do not know whether sharing has stopped, so the link may still work/));
});

test("before the press, the page says who can see the position and for how long", async () => {
  const shares = /“I'm OK” also puts your position on the link\. Everyone who has the link can see it until your next position, until you stop sharing or until the trip ends/;
  const { main, press, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  expect(text()).toMatch(shares);
  // A screen reader reads it out together with the button.
  const okButton = main().getByRole("button", { name: "I'm OK" });
  expect(document.getElementById(okButton.getAttribute("aria-describedby")!)!.textContent).toMatch(shares);
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  expect(text()).not.toMatch(shares);
});

test("a position that arrives after she stopped sharing is not sent", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  await act(async () => browser.answer({ lat: 53.81, lon: -1.50 }));
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/checkin", "/api/trips/stop-sharing"]);
});

test.each([
  ["works", undefined],
  ["fails", noNetwork],
])("Stop sharing, then I'm OK before the reply: no position, also when the stop %s", async (_, answer) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  const { press, server, text } = page;
  await activeTrip();
  const stopped = hold(server, "/api/trips/stop-sharing");
  await press("Stop sharing");
  await press("I'm OK");
  expect(browser.asked).not.toHaveBeenCalled();
  expect(text()).not.toMatch(/also puts your position on the link/);
  await stopped(answer);
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved\. Nobody else sees this check-in\./));
  expect(browser.asked).not.toHaveBeenCalled();
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/stop-sharing", "/api/trips/checkin"]);
  if (answer) await staysStopped(page, browser, 0);
  else expect(text()).toContain("Nobody can see this trip");
});

test.each([
  ["works", undefined],
  ["fails", noNetwork],
])("I'm OK, then Stop sharing before the position is there: no position, also when the stop %s", async (_, answer) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  const { press, server, text } = page;
  await activeTrip();
  const checkedIn = hold(server, "/api/trips/checkin");
  await press("I'm OK");
  expect(browser.asked).toHaveBeenCalledTimes(1);
  const { instead } = server;
  server.instead = (path, body) => (path === "/api/trips/stop-sharing" ? answer?.() : instead(path, body));
  await press("Stop sharing");
  await act(async () => browser.answer(HERE)); // while the requests are on their way
  await checkedIn();
  await waitFor(() => expect(text()).toMatch(answer ? /the link may still work/ : /Nobody can see this trip/));
  expect(server.sent.map(([path]) => path)).toEqual([
    "/api/trips/checkin",
    "/api/trips/stop-sharing",
    "/api/trips/stop-sharing",
  ]);
  if (answer) await staysStopped(page, browser, 1);
});

/** The stop has failed. That stays visible, no position is asked for, and a second try works. */
async function staysStopped(
  { main, press, server, text }: Awaited<ReturnType<typeof openPage>>,
  browser: ReturnType<typeof stubGeolocation>,
  asked: number,
) {
  const failed = /^(We could not stop sharing|We do not know whether sharing has stopped), so the link may still work\./;
  const isVisible = () => expect(main().getByText(failed)).toBeDefined();
  isVisible();
  const before = server.sent.length;
  await press("I'm OK");
  await waitFor(() => expect(server.sent).toHaveLength(before + 1));
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved\. Nobody else sees this check-in\./));
  isVisible();
  expect(text()).toMatch(/your position does not go on the link any more/);
  expect(text()).not.toMatch(/also puts your position|Your position is added|your position is on the link/);
  expect(browser.asked).toHaveBeenCalledTimes(asked);
  expect(positionsIn(server.sent)).toEqual([]);

  server.instead = () => undefined;
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  expect(text()).not.toMatch(/may still work/);
}

// "Stop sharing" does not wait for another request that is on its way.

test.each([
  ["has not reached the server", "instead"],
  ["has its answer on the way", "onTheWay"],
] as const)("Stop sharing ends the link at once while “I'm OK” %s", async (_, where) => {
  stubGeolocation();
  const { press, server, text } = await openPage({
    trip: trip({ ...WITH_POSITION, last_location: { ...HERE, at: inMinutes(-2) } }),
  });
  await activeTrip();
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  server[where] = async (path: string) => {
    if (path === "/api/trips/checkin") await released;
    return undefined;
  };
  await press("I'm OK");
  await press("Stop sharing");
  await waitFor(() => expect(server.trip).toMatchObject({ share_enabled: false, last_location: null }));
  expect(text()).not.toMatch(/The link no longer works/); // the page says so when it knows it

  await act(async () => release());
  await waitFor(() => expect(text()).toContain("The link no longer works."));
  expect(text()).toContain("Nobody can see this trip");
  expect(text()).toMatch(/Your check-in is saved/);
  expect(positionsIn(server.sent)).toEqual([]);
  expect(localStorage).toHaveLength(0);
});

test("Stop sharing ends the old link at once while a new one is being made, and then the new one too", async () => {
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let stops = 0;
  server.instead = async (path) => {
    if (path === "/api/trips/stop-sharing" && ++stops === 1) await released;
    return undefined;
  };
  await press("Make a new link");
  await press("Stop sharing");
  await waitFor(() => expect(server.trip!.share_enabled).toBe(false));

  await act(async () => release());
  await waitFor(() => expect(text()).toContain("The link no longer works."));
  expect(server.sent.map(([path]) => path)).toEqual([
    "/api/trips/stop-sharing",
    "/api/trips/stop-sharing",
    "/api/trips/share",
    "/api/trips/stop-sharing",
  ]);
  expect(server.trip!.share_enabled).toBe(false);
  expect(text()).toContain("Nobody can see this trip");
  expect(main().queryByRole("textbox", { name: "Link to this trip" })).toBeNull();
});

test("the stop that goes out at once can fail without a word, because the one after it says how it went", async () => {
  stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  const checkedIn = hold(server, "/api/trips/checkin");
  const { instead } = server;
  let stops = 0;
  server.instead = (path, body) =>
    path === "/api/trips/stop-sharing" && ++stops === 1 ? tooMany() : instead(path, body);
  await press("I'm OK");
  await press("Stop sharing");
  expect(main().queryByRole("alert")).toBeNull();
  await checkedIn();
  await waitFor(() => expect(text()).toContain("The link no longer works."));
  expect(server.trip!.share_enabled).toBe(false);
  expect(main().queryByRole("alert")).toBeNull();
});

test("a position that waits behind another request is not sent when she stops sharing before its turn", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  const answered = hold(server, "/api/trips/checkin");
  await press("Add 15 minutes");
  await act(async () => browser.answer(HERE));
  await press("Stop sharing");
  await answered();
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  expect(positionsIn(server.sent)).toEqual([]);
});

test("a position that waits behind another request is not sent once she has signed out", async () => {
  const browser = stubGeolocation();
  const { go, main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(server, "/api/trips/checkin");
  await press("Add 15 minutes");
  await act(async () => browser.answer(HERE));
  await go("/app/settings");
  await press("Sign out");
  await answered();
  await go("/app/check-in");
  await main().findByRole("heading", { name: /Safety Check-in/ });
  expect(positionsIn(server.sent)).toEqual([]);
});

test("a position that was on its way when she stopped sharing is not called visible after the stop", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(server, "/api/trips/checkin");
  await act(async () => browser.answer(HERE));
  await press("Stop sharing");
  await answered();
  await waitFor(() => expect(text()).toContain("The link no longer works."));
  expect(text()).not.toMatch(/position is on the link/);
});

test("a stop that failed says nothing about a position that was never shared", async () => {
  const { press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = (path) => (path === "/api/trips/stop-sharing" ? noNetwork() : undefined);
  await press("Stop sharing");
  await waitFor(() => expect(text()).toMatch(/may still work/));
  expect(text()).not.toMatch(/your position does not go on the link any more/);
});

test("a stop that failed also counts after a visit to another page, until she chooses sharing again", async () => {
  const browser = stubGeolocation();
  const { go, main, press, server, text, tick } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  server.instead = (path) => (path === "/api/trips/stop-sharing" ? noNetwork() : undefined);
  await press("Stop sharing");
  await waitFor(() => expect(text()).toMatch(/may still work/));
  await go("/app/settings");
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByRole("alert").textContent).toMatch(/the link may still work/);
  expect(main().queryByRole("button", { name: "Make a new link" })).toBeNull(); // it would share her position again
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(browser.asked).not.toHaveBeenCalled();

  server.instead = () => undefined;
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  await tick(LOCATION);
  await press("Make a link");
  await main().findByRole("textbox", { name: "Link to this trip" });
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(positionsIn(server.sent)).toHaveLength(1));
});

test("a guest whose stop failed is told to sign in, because there is no button to press again", async () => {
  const { go, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = (path) => (path === "/api/trips/stop-sharing" ? noNetwork() : undefined);
  await press("Stop sharing");
  await waitFor(() => expect(text()).toMatch(/may still work/));
  await endSession(server);
  await waitFor(() => expect(text()).toMatch(/the link may still work\. Sign in to stop sharing\./));
  await go("/app/help");
  await go("/app/check-in");
  await activeTrip();
  expect(text()).toMatch(/the link may still work\. Sign in to stop sharing\./);
  expect(text()).not.toMatch(/Press it again/);
});

test("Stop sharing also counts for a new link that is still being made", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  const oldLinkIsGone = hold(server, "/api/trips/stop-sharing");
  await press("Make a new link");
  await press("Stop sharing");
  server.instead = (path) => (path === "/api/trips/stop-sharing" ? noNetwork() : undefined); // for the new link
  await oldLinkIsGone();
  await waitFor(() => expect(text()).toMatch(/We do not know whether sharing has stopped, so the link may still work/));
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(browser.asked).not.toHaveBeenCalled();
});

test("Stop sharing still counts for the new link when the page has seen in between that the old one is gone", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  const oldLinkIsGone = hold(server, "/api/trips/stop-sharing");
  await press("Make a new link");
  await press("Stop sharing");
  const newLinkIsMade = hold(server, "/api/trips/share");
  await oldLinkIsGone();
  await later(1);
  await waitFor(() => expect(localStorage).toHaveLength(0));
  server.instead = stopFails(noNetwork); // for the new link
  await newLinkIsMade();
  await waitFor(() => expect(text()).toMatch(/We do not know whether sharing has stopped, so the link may still work/));
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(browser.asked).not.toHaveBeenCalled();
});

// "Make a new link" also ends the old one. She may want to cut somebody off, so it counts from the press on.

const tooMany = () => refuse(429, "rate_limited", "Too many tries in a short time.");
const NOT_STOPPED = [
  ["does not reach the server", noNetwork],
  ["is refused", tooMany],
] as const;
const STOPS = [["works", undefined], ...NOT_STOPPED] as const;
const stopFails = (how: () => Response) => (path: string) => (path === "/api/trips/stop-sharing" ? how() : undefined);

/** The old link may still work. That stays visible, and her check-in is saved without her position. */
async function keepsHerPositionBack(
  { main, press, server, text }: Awaited<ReturnType<typeof openPage>>,
  browser: ReturnType<typeof stubGeolocation>,
  asked: number,
) {
  const isVisible = () => expect(main().getByRole("alert").textContent).toMatch(/old link (may )?still works?/);
  isVisible();
  expect(text()).toMatch(/You asked for a new link, and the old one may still work, so your position does not go on it\./);
  expect(text()).toMatch(/No new position is added\./);
  const before = server.sent.length;
  await press("I'm OK");
  await waitFor(() => expect(server.sent).toHaveLength(before + 1));
  await waitFor(() =>
    expect(text()).toContain("Your check-in is saved without your position, because the old link may still work."),
  );
  isVisible();
  expect(text()).not.toMatch(/also puts your position|changes with your next position|your position is on the link/);
  expect(browser.asked).toHaveBeenCalledTimes(asked);
  expect(positionsIn(server.sent)).toEqual([]);
}

/** The next try works, and with the new link she shares her position again. */
async function sharesAgain(
  { main, press, server, text }: Awaited<ReturnType<typeof openPage>>,
  browser: ReturnType<typeof stubGeolocation>,
) {
  server.instead = () => undefined;
  await press("Make a new link");
  await main().findByRole("textbox", { name: "Link to this trip" });
  await waitFor(() => expect(text()).toMatch(/also puts your position on the link/));
  expect(text()).not.toMatch(/old link may still work|the old one may still work/);
  browser.asked.mockClear();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(positionsIn(server.sent)).toHaveLength(1));
}

test.each(NOT_STOPPED)("a new link, when the stop of the old one %s: from then on no position", async (_, how) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  page.server.instead = stopFails(how);
  await page.press("Make a new link");
  await page.main().findByRole("alert");
  await keepsHerPositionBack(page, browser, 0);
  await sharesAgain(page, browser);
});

test("a refused stop of the old link: the page says that the old link may still work", async () => {
  const { main, press, server } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = stopFails(tooMany);
  await press("Make a new link");
  expect((await main().findByRole("alert")).textContent).toBe(
    "There is no new link, and the old link may still work. Too many tries in a short time.",
  );
});

test("a new link when the trip is not open any more: nothing says that the old link may still work", async () => {
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = noReload;
  server.trip = null;
  await press("Make a new link");
  expect((await main().findByRole("alert")).textContent).toBe("There is no new link. You have no open trip.");
  server.instead = () => undefined;
  await later(1);
  await form();
  expect(text()).toMatch(/is not open any more/);
});

test.each(STOPS)(
  "Make a new link, then I'm OK before the reply: no position, also when the stop %s",
  async (_, how) => {
    const browser = stubGeolocation();
    const page = await openPage({ trip: trip(WITH_POSITION) });
    const { main, press, server, text } = page;
    await activeTrip();
    const answered = hold(server, "/api/trips/stop-sharing");
    await press("Make a new link");
    expect(text()).not.toMatch(/also puts your position|changes with your next position/);
    await press("I'm OK");
    await answered(how);
    await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
    expect(browser.asked).not.toHaveBeenCalled();
    expect(positionsIn(server.sent)).toEqual([]);
    if (how) return keepsHerPositionBack(page, browser, 0);
    expect(main().getByRole("textbox", { name: "Link to this trip" })).toBeDefined();
    expect(text()).toContain("Your check-in is saved. Nobody else sees this check-in.");
    expect(text()).not.toMatch(/may still work/);
  },
);

test.each(STOPS)(
  "I'm OK, then Make a new link before the position is there: no position, also when the stop %s",
  async (_, how) => {
    const browser = stubGeolocation();
    const page = await openPage({ trip: trip(WITH_POSITION) });
    const { main, press, server, text } = page;
    await activeTrip();
    const checkedIn = hold(server, "/api/trips/checkin");
    await press("I'm OK");
    expect(browser.asked).toHaveBeenCalledTimes(1);
    await press("Make a new link");
    await act(async () => browser.answer(HERE)); // while both requests are on their way
    if (how) server.instead = stopFails(how);
    await checkedIn();
    if (how) {
      await main().findByRole("alert");
      expect(text()).toContain("Your check-in is saved without your position, because the old link may still work.");
      return keepsHerPositionBack(page, browser, 1);
    }
    await main().findByRole("textbox", { name: "Link to this trip" });
    expect(positionsIn(server.sent)).toEqual([]);
  },
);

test("a position that waits behind another request is not sent when she asks for a new link before its turn", async () => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  const { main, press, server, text } = page;
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(server, "/api/trips/checkin");
  await press("Add 15 minutes");
  await act(async () => browser.answer(HERE));
  await press("Make a new link");
  server.instead = stopFails(noNetwork);
  await answered();
  await main().findByRole("alert");
  expect(positionsIn(server.sent)).toEqual([]);
  expect(text()).toContain("Your check-in is saved without your position, because the old link may still work.");
  await keepsHerPositionBack(page, browser, 1);
});

test("a position that was on its way when she asked for a new link is not called visible on the new one", async () => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(server, "/api/trips/checkin");
  await act(async () => browser.answer(HERE));
  await press("Make a new link");
  await answered();
  await main().findByRole("textbox", { name: "Link to this trip" });
  expect(text()).toMatch(/There is none on it yet/);
  expect(text()).not.toMatch(/your position is on the link/);
});

test("a position that was on its way is on the old link when the stop fails, and the page says so", async () => {
  const browser = stubGeolocation();
  const { main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  const answered = hold(server, "/api/trips/checkin");
  await act(async () => browser.answer(HERE));
  await press("Make a new link");
  server.instead = stopFails(noNetwork);
  await answered();
  await main().findByRole("alert");
  expect(text()).toContain("Your check-in is saved, and your position is on the link.");
  expect(text()).not.toMatch(/saved without your position/);
});

test.each(NOT_STOPPED)("a new link, when the stop %s: it also counts after a visit to another page", async (_, how) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  const { go, main, press, server } = page;
  await activeTrip();
  server.instead = stopFails(how);
  await press("Make a new link");
  await main().findByRole("alert");
  await go("/app/settings");
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByRole("alert").textContent).toBe(
    "You asked for a new link, but the old link may still work. Press “Make a new link” again, or stop sharing.",
  );
  await keepsHerPositionBack(page, browser, 0);
  await sharesAgain(page, browser);
});

test("a new link that she asks for and then leaves the page: the old link counts as before, until it is gone", async () => {
  const browser = stubGeolocation();
  const { go, main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  const answered = hold(server, "/api/trips/stop-sharing");
  await press("Make a new link");
  await go("/app/settings");
  await go("/app/check-in");
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/saved without your position, because the old link may still work/));
  expect(browser.asked).not.toHaveBeenCalled();
  await answered();
  await main().findByRole("textbox", { name: "Link to this trip" });
  expect(text()).not.toMatch(/may still work/);
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
});

test("when the trip loads again without a link, the old link is gone, and a later link shares her position", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/stop-sharing");
  await press("Make a new link");
  await lose();
  await waitFor(() => expect(text()).toContain("Nobody can see this trip, because it has no link."));
  await press("I'm OK");
  await waitFor(() => expect(text()).toContain("Your check-in is saved. Nobody else sees this check-in."));
  server.trip = trip(WITH_POSITION); // made on another device
  await later(1);
  await waitFor(() => expect(text()).toMatch(/also puts your position on the link/));
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
});

test("a guest whose new link failed is told to sign in, because there is no button to press again", async () => {
  const { go, main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  server.instead = stopFails(noNetwork);
  await press("Make a new link");
  await main().findByRole("alert");
  await endSession(server);
  await go("/app/help");
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByRole("alert").textContent).toBe(
    "You asked for a new link, but the old link may still work. Sign in to stop sharing.",
  );
  expect(text()).not.toMatch(/Press “Make a new link” again/);
});

test.each(["Stop sharing", "Make a new link"])(
  "%s that failed still counts when she has taken the trip off the screen and signs in again",
  async (button) => {
    const browser = stubGeolocation();
    const { go, main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
    await activeTrip();
    server.instead = stopFails(noNetwork);
    await press(button);
    await main().findByRole("alert");
    await endSession(server);
    await main().findByRole("heading", { name: "You are signed out on this device" });
    await press("Remove this from the screen");
    expect(text()).not.toMatch(/Saddar/);
    server.me = ACCOUNT;
    await go("/app/help");
    await later(2);
    await go("/app/check-in");
    await activeTrip();
    expect(main().getByRole("alert").textContent).toMatch(/the (old )?link may still work/);
    await press("I'm OK");
    await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
    expect(browser.asked).not.toHaveBeenCalled();
    expect(positionsIn(server.sent)).toEqual([]);
  },
);

test("Stop sharing after a new link that failed: when that fails too, there is no way around it", async () => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  page.server.instead = stopFails(noNetwork);
  await page.press("Make a new link");
  await page.main().findByRole("alert");
  await page.press("Stop sharing");
  await waitFor(() => expect(page.text()).toMatch(/We do not know whether sharing has stopped, so the link may still work/));
  expect(page.main().queryByRole("button", { name: "Make a new link" })).toBeNull();
  await staysStopped(page, browser, 0);
});

test.each(LOST)("Stop sharing with a lost reply (%s), twice: the page never says that it failed", async (_, how) => {
  const { main, press, server } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = noReload;
  server.onTheWay = async (path) => (path === "/api/trips/stop-sharing" ? how() : undefined);
  for (const presses of [1, 2]) {
    await press("Stop sharing");
    await waitFor(() => expect(server.sent).toHaveLength(presses));
    expect((await main().findByRole("alert")).textContent).toMatch(
      /^We do not know whether sharing has stopped, so the link may still work\./,
    );
    expect(server.trip!.share_enabled).toBe(false);
  }
});

test("Stop sharing that the server refuses: the page says that it failed", async () => {
  const { main, press, server } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.instead = stopFails(tooMany);
  await press("Stop sharing");
  expect((await main().findByRole("alert")).textContent).toBe(
    "We could not stop sharing, so the link may still work. Too many tries in a short time.",
  );
});

// The press is kept in the browser: phones load a tab again by themselves, and she can have a second one open.
// `Reload.test.tsx` has the test for a page that is loaded again.

const PRESSES = [
  { button: "Stop sharing", stored: "stop", says: "You pressed “Stop sharing”, but the link may still work." },
  { button: "Make a new link", stored: "new link", says: "You asked for a new link, but the old link may still work." },
];
const KEY = "sheroute.press.trip-1";

/** An open trip that shares her position, and `button` did not reach the server. */
async function failToEndTheLink(button: string) {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  page.server.instead = stopFails(noNetwork);
  await page.press(button);
  await page.main().findByRole("alert");
  return { ...page, browser };
}

/** She presses "I'm OK". It is saved, and nothing asks for her position. */
async function checksInWithoutPosition(
  { main, press, server, text }: Pick<Awaited<ReturnType<typeof openPage>>, "main" | "press" | "server" | "text">,
  browser: ReturnType<typeof stubGeolocation>,
  says: string,
) {
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved/));
  expect(main().getByRole("alert").textContent).toContain(says);
  expect(text()).not.toMatch(/also puts your position|your position is on the link/);
  expect(browser.asked).not.toHaveBeenCalled();
  expect(positionsIn(server.sent)).toEqual([]);
}

test.each(PRESSES)("$button in another tab changes the words here, until the link is gone", async ({ stored, says }) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  expect(page.text()).toMatch(/also puts your position on the link/);
  const inAnotherTab = (change: () => void) =>
    act(async () => {
      change();
      window.dispatchEvent(new StorageEvent("storage"));
    });
  await inAnotherTab(() => localStorage.setItem(KEY, stored));
  expect(page.main().getByRole("alert").textContent).toContain(says);
  await checksInWithoutPosition(page, browser, says);
  await inAnotherTab(() => localStorage.removeItem(KEY));
  expect(page.main().queryByRole("alert")).toBeNull();
  expect(page.text()).toMatch(/also puts your position on the link/);
});

test.each(PRESSES)("$button in another tab counts at the next check-in, also when this tab did not hear of it", async ({ stored, says }) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  localStorage.setItem(KEY, stored);
  await checksInWithoutPosition(page, browser, says);
});

test("“Add 15 minutes” sends no position and shows a press from another tab", async () => {
  const { main, press, server } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  localStorage.setItem(KEY, "stop");
  await press("Add 15 minutes");
  await main().findByText(/Your arrival time is now/);
  expect(main().getByRole("alert").textContent).toContain(PRESSES[0]!.says);
  expect(positionsIn(server.sent)).toEqual([]);
});

test("a position that the phone finds after a press in another tab is not sent", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await press("I'm OK");
  await waitFor(() => expect(text()).toMatch(/Adding your position/));
  localStorage.setItem(KEY, "stop");
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(text()).not.toMatch(/Adding your position/));
  expect(positionsIn(server.sent)).toEqual([]);
});

test("Stop sharing in another tab while a new link is being made here still counts for the new link", async () => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  const newLinkIsMade = hold(page.server, "/api/trips/share");
  await page.press("Make a new link");
  await waitFor(() => expect(localStorage).toHaveLength(0)); // the old link is gone
  localStorage.setItem(KEY, "stop");
  await newLinkIsMade();
  await page.main().findByRole("textbox", { name: "Link to this trip" });
  await checksInWithoutPosition(page, browser, PRESSES[0]!.says);
});

test.each(PRESSES)("an older answer without a link does not forget $button for a newer link", async ({ stored, says }) => {
  const browser = stubGeolocation();
  const page = await openPage({ trip: trip() });
  await activeTrip();
  const answered = hold(page.server, "/api/trips/current");
  await later(1);
  // In another tab she makes a link in the meantime, and the press that should end it fails.
  localStorage.setItem(KEY, stored);
  await answered(() => Response.json(trip({ expected_arrival: inMinutes(41) })));
  await page.main().findByText("in 40 minutes");
  expect(localStorage.getItem(KEY)).toBe(stored);

  page.server.instead = () => undefined;
  page.server.trip = trip(WITH_POSITION);
  await later(1);
  await waitFor(() => expect(page.text()).toMatch(/Link made at/));
  await checksInWithoutPosition(page, browser, says);
});

test("a press for another trip counts for nothing, and it stays for that trip", async () => {
  const browser = stubGeolocation();
  localStorage.setItem("sheroute.press.trip-0", "stop");
  const { main, press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  expect(main().queryByRole("alert")).toBeNull();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalledTimes(1));
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(positionsIn(server.sent)).toHaveLength(1));
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  expect({ ...localStorage }).toEqual({ "sheroute.press.trip-0": "stop" });
});

type Failed = Awaited<ReturnType<typeof failToEndTheLink>>;
const LINK_IS_GONE: [string, (page: Failed) => Promise<void>][] = [
  ["a stop works", ({ press }) => press("Stop sharing")],
  ["she ends the trip", ({ press }) => press("I've arrived")],
  [
    "the trip loads without a link",
    ({ server }) => {
      server.trip = trip();
      return later(1);
    },
  ],
];

test.each(PRESSES.flatMap(({ button }) => LINK_IS_GONE.map(([when, end]) => ({ button, when, end }))))(
  "$button that failed is forgotten when $when",
  async ({ button, end }) => {
    const page = await failToEndTheLink(button);
    expect(localStorage).toHaveLength(1);
    page.server.instead = () => undefined;
    await end(page);
    await waitFor(() => expect(localStorage).toHaveLength(0));
  },
);

// Someone else can have signed in in another tab. Then the server answers about that person.
const NOT_ABOUT_HER = [
  { about: "no open trip", answer: null },
  { about: "another trip", answer: trip({ ...WITH_POSITION, id: "trip-2", destination_name: "Hayatabad" }) },
];
const NEXT = PRESSES.flatMap(({ button }) =>
  [...new Set(["a look at the page", "I've arrived", "Stop sharing", button])].flatMap((next) =>
    NOT_ABOUT_HER.map((one) => ({ button, next, ...one })),
  ),
);

test.each(NEXT)("$button that failed is not forgotten when the answer to $next is about $about", async ({ next, answer, button }) => {
  const { main, press, server } = await failToEndTheLink(button);
  server.instead = () => undefined;
  server.trip = answer;
  await (next === "a look at the page" ? later(1) : press(next));
  const hasTrip = answer && next !== "I've arrived";
  await main().findByRole("heading", { name: hasTrip ? "Your trip to Hayatabad" : "Start a trip" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(localStorage.getItem(KEY)).not.toBeNull();
});

test("a new link that works after one that failed forgets the press", async () => {
  const { main, press, server } = await failToEndTheLink("Make a new link");
  server.instead = () => undefined;
  await press("Make a new link");
  await main().findByRole("textbox", { name: "Link to this trip" });
  expect(localStorage).toHaveLength(0);
});

test.each(PRESSES)("$button also counts in a browser that refuses to store anything", async ({ button, says }) => {
  const refuses = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(refuses);
  }
  const { browser, ...page } = await failToEndTheLink(button);
  await page.go("/app/settings");
  await page.go("/app/check-in");
  await activeTrip();
  await checksInWithoutPosition(page, browser, says);
  page.server.instead = () => undefined;
  await page.press("Stop sharing");
  await waitFor(() => expect(page.text()).toContain("The link no longer works."));
  expect(page.main().queryByRole("alert")).toBeNull();
  const newLinkFromAnotherDevice = async () => {
    page.server.trip = trip(WITH_POSITION);
    await later(1);
    await waitFor(() => expect(page.text()).toMatch(/also puts your position on the link/));
  };
  await newLinkFromAnotherDevice();

  // The press also goes when the trip loads without a link.
  page.server.instead = stopFails(noNetwork);
  await page.press(button);
  await page.main().findByRole("alert");
  page.server.trip = trip();
  await later(1);
  await waitFor(() => expect(page.text()).toContain("Nobody can see this trip"));
  await newLinkFromAnotherDevice();
});

// The sign-out of the person before can come very late. She is still signed in, so every press goes on as before.

async function lateSignOutOfBilal() {
  const otherTab = new BroadcastChannel("sheroute.sign-out");
  onTestFinished(() => otherTab.close());
  otherTab.postMessage({ accountId: BILAL.id, news: "signed out" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

test("after the late sign-out of someone else, “Start trip” shows the trip and its link at once", async () => {
  const { chooseSaddar, main, press, tick, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("18:30");
  await tick(SHARE);
  await lateSignOutOfBilal();
  await press("Start trip");
  await activeTrip();
  expect(main().getByRole<HTMLInputElement>("textbox", { name: "Link to this trip" }).value).toBe(linkNumber(1));
});

test("after the late sign-out of someone else, “I'm OK” puts her position on the link", async () => {
  const browser = stubGeolocation();
  const { press, server, text } = await openPage({ trip: trip(WITH_POSITION) });
  await activeTrip();
  await lateSignOutOfBilal();
  await press("I'm OK");
  await waitFor(() => expect(browser.asked).toHaveBeenCalled());
  await act(async () => browser.answer(HERE));
  await waitFor(() => expect(text()).toMatch(/Your check-in is saved, and your position is on the link/));
  expect(server.sent).toEqual([
    ["/api/trips/checkin", {}],
    ["/api/trips/checkin", { location: HERE }],
  ]);
});

test("after the late sign-out of someone else, “I've arrived” takes the trip off the screen", async () => {
  const { press } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  await lateSignOutOfBilal();
  await press("I've arrived");
  await form();
  expect(document.activeElement!.textContent).toBe("Your trip to Saddar has ended. Its link no longer works.");
});

// Sharing from her own phone

async function startWithLink(contacts = [SANA], contact = "Sana", options?: Parameters<typeof renderApp>[1]) {
  const page = await openPage({ contacts }, options);
  await page.chooseSaddar();
  page.typeTime("18:30");
  await page.tick(SHARE);
  if (contact) await page.user.selectOptions(page.main().getByRole("combobox", { name: /^Trusted contact/ }), contact);
  await page.press("Start trip");
  await activeTrip();
  return page;
}

test("she sends the link herself, and sees the whole text before that", async () => {
  const { main, press, text, user } = await startWithLink();
  const url = linkNumber(1);
  expect(main().getByRole<HTMLInputElement>("textbox", { name: "Link to this trip" }).value).toBe(url);
  expect(text()).toContain("Link made at 18:05");
  expect(text()).toMatch(/SheRoute sends nothing/);
  expect(text()).toMatch(/shows this address only once/);

  const message = `This link shows my trip on SheRoute: ${url}`;
  expect(main().getByText(message)).toBeDefined();
  const sms = main().getByRole("link", { name: "Text message to Sana" }).getAttribute("href")!;
  expect(sms).toBe(`sms:+923012345678?&body=${encodeURIComponent(message)}`);
  const whatsapp = main().getByRole("link", { name: /^WhatsApp to Sana/ });
  expect(whatsapp.getAttribute("href")).toBe(`https://wa.me/923012345678?text=${encodeURIComponent(message)}`);
  expect(whatsapp.getAttribute("rel")).toBe("noreferrer");

  expect(text()).toContain(
    "As soon as you press “WhatsApp”, WhatsApp sees this text and the phone number, and the history of your browser can keep them.",
  );

  await press("Copy link");
  expect(await navigator.clipboard.readText()).toBe(url);
  expect(main().getByText("The link is copied.")).toBeDefined();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("blocked"));
  await user.click(main().getByRole("button", { name: "Copy link" }));
  expect(main().getByText(/did not let us copy/)).toBeDefined();
});

test.each([
  ["a contact without a number", [NO_PHONE], "Hira"],
  ["no contact", [], ""],
])("%s: her own apps ask her whom to send it to", async (_, contacts, name) => {
  const { main, text } = await startWithLink(contacts, name);
  expect(main().getByRole("link", { name: "Text message" }).getAttribute("href")).toMatch(/^sms:\?&body=/);
  expect(main().getByRole("link", { name: /^WhatsApp/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(text()).toContain("WhatsApp sees this text, and the history of your browser can keep it.");
});

test("the address of the link is still there after a visit to another page", async () => {
  const { go, main } = await startWithLink();
  await go("/app/settings");
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByRole<HTMLInputElement>("textbox", { name: "Link to this trip" }).value).toBe(linkNumber(1));
});

test("a link whose address is lost can be replaced", async () => {
  const { main, press, server, text } = await openPage({ trip: trip({ ...SHARED, share_location: true }) });
  await activeTrip();
  expect(text()).toContain("Link made at 18:00");
  expect(text()).toMatch(/cannot show the address of this link again/);
  expect(main().queryByRole("button", { name: "Copy link" })).toBeNull();
  await press("Make a new link");
  expect(await main().findByRole("textbox", { name: "Link to this trip" })).toBeDefined();
  expect(server.sent).toEqual([
    ["/api/trips/stop-sharing", undefined],
    ["/api/trips/share", { share_location: true }],
  ]);
  expect(text()).toMatch(/The old link no longer works/);
});

test.each(LOST)("a first link with a lost reply (%s): it can exist, and she can get another one", async (_, how) => {
  const { main, press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/share", how);
  await press("Make a link");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether there is a new link\. If there is one, nobody has seen its address\. Press again for a link that you can send\. /,
  );
  await waitFor(() => expect(text()).toMatch(/Link made at 18:05/));
  expect(text()).not.toMatch(/There is no new link|has no link|old link no longer works/);
  server.onTheWay = async () => undefined;
  await press("Make a new link");
  expect(await main().findByRole("textbox", { name: "Link to this trip" })).toBeDefined();
  expect(text()).not.toMatch(/do not know whether there is a new link/);
});

test("a new link with a lost reply: the old one is gone, and stopping settles it", async () => {
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/share");
  await press("Make a new link");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether there is a new link\. If there is one, nobody has seen its address\. The old link no longer works\./,
  );
  await waitFor(() => expect(text()).toMatch(/Link made at 18:05/));
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip, because it has no link."));
  expect(text()).toContain("The link no longer works.");
  expect(text()).not.toMatch(/do not know whether there is a new link/);
});

test("a new link, when nothing can be loaded: the page does not say that there is no link, and a second press works", async () => {
  const { main, press, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  server.instead = noReload;
  const lose = loseReply(server, "/api/trips/share");
  await press("Make a link");
  await lose();
  await waitFor(() => expect(text()).toMatch(/We do not know whether there is a new link/));
  expect(text()).not.toMatch(/has no link/);
  server.onTheWay = async () => undefined;
  await press("Make a link");
  expect(await main().findByRole<HTMLInputElement>("textbox", { name: "Link to this trip" })).toBeDefined();
  // The server refuses a second link while there is one.
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/share", "/api/trips/stop-sharing", "/api/trips/share"]);
});

test("a new link whose first step has a lost reply: nothing is known about the old link, and no new one is made", async () => {
  const { main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  const lose = loseReply(server, "/api/trips/stop-sharing");
  await press("Make a new link");
  await lose();
  expect((await main().findByRole("alert")).textContent).toMatch(
    /^We do not know whether the old link still works, so we did not make a new one\. Look below before you press again\./,
  );
  await waitFor(() => expect(text()).toContain("Nobody can see this trip, because it has no link."));
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/stop-sharing"]);
});

test("a guest who does not know the link is told to sign in, because there is no button to stop it", async () => {
  const { server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  expect(text()).toMatch(/You see this for your own link too, for example after you sign out/);
  expect(text()).toMatch(/If you did not make a link at the time above, stop sharing\./);
  await endSession(server);
  await waitFor(() => expect(text()).toMatch(/If you did not make a link at the time above, sign in to stop sharing\./));
});

test("a link that someone else made in the meantime is noticed", async () => {
  const { main, server, text } = await startWithLink();
  server.trip = { ...server.trip!, shared_since: inMinutes(3) };
  await later(4);
  await waitFor(() => expect(text()).toContain("Link made at 18:08"));
  expect(main().queryByRole("textbox", { name: "Link to this trip" })).toBeNull();
  expect(text()).not.toContain("secret-1");
  expect(text()).toMatch(/If you did not make a link at the time above, stop sharing/);
});

test("sharing can be stopped and started on the way, and the location is off again", async () => {
  const { main, press, server, text } = await startWithLink();
  await press("Stop sharing");
  await waitFor(() => expect(text()).toContain("Nobody can see this trip"));
  expect(text()).not.toContain("secret-1");
  expect(main().getByRole<HTMLInputElement>("checkbox", { name: LOCATION }).checked).toBe(false);
  await press("Make a link");
  expect((await main().findByRole<HTMLInputElement>("textbox", { name: "Link to this trip" })).value).toBe(linkNumber(2));
  expect(server.sent.at(-1)).toEqual(["/api/trips/share", { share_location: false }]);
  expect(text()).toMatch(/It never shows your position/);
});

// Late

test("overdue shows the reminder, the ways to share and the emergency numbers", async () => {
  const { main, press, server, text } = await startWithLink();
  expect(text()).not.toContain("Your arrival time has passed");
  server.me = "offline"; // the reminder needs no network
  await later(26);
  const reminder = await main().findByRole("alert");
  expect(reminder.textContent).toMatch(/Your arrival time has passed/);
  expect(reminder.textContent).toMatch(/SheRoute has told nobody/);
  expect(main().getByRole("link", { name: /^WhatsApp to Sana/ })).toBeDefined();
  await press("Open emergency numbers");
  expect(screen.getByRole("dialog", { name: "Emergency numbers" })).toBeDefined();
});

test("a trip that the server calls overdue is overdue", async () => {
  const { main } = await openPage({ trip: trip({ expected_arrival: inMinutes(-1), status: "overdue" }) });
  expect((await main().findByRole("alert")).textContent).toMatch(/Your arrival time has passed/);
});

test("the simulated alert is announced as one, and recorded as one", async () => {
  const waiting = trip({ notify_contact: true, contact_id: SANA.id });
  const { main, server, text } = await openPage({ contacts: [SANA], trip: waiting });
  await activeTrip();
  expect(main().getByText("Demo. Nobody is contacted.")).toBeDefined();
  expect(text()).toMatch(/still open at 18:45.*“I'm OK” does not stop it/);
  expect(text()).not.toContain("Demo: no message was sent.");

  server.trip = {
    ...waiting,
    status: "overdue",
    demo_notification: { message: "Demo: no message was sent.", recorded_at: inMinutes(41), status: "not_sent" },
  };
  await later(42);
  expect(await main().findByText("Demo: no message was sent.")).toBeDefined();
  expect(text()).toMatch(/Recorded at 18:46/);
  expect(text()).toMatch(/Nobody was contacted\. If someone should know, tell them yourself/);
  expect(text()).not.toMatch(/\b(help is|on (its|the) way|was alerted|has been alerted|notified)\b/i);
});

test("with a mail server, the page says who gets the email, and only then that it was sent", async () => {
  const waiting = trip({ notify_contact: true, contact_id: SANA.id });
  const contact = { ...SANA, email: "sana@example.org" };
  const alertService = { email_configured: true, plain: "One email." };
  const { main, server, text } = await openPage({ contacts: [contact], trip: waiting, alertService });
  await activeTrip();
  await main().findByText(/^Email to/);
  expect(text()).toMatch(/still open at 18:45, SheRoute sends one email/);
  const say = async (status: "failed" | "sent", message: string) => {
    server.trip = { ...waiting, status: "overdue", demo_notification: { message, recorded_at: inMinutes(0), status } };
    await later(42);
    await main().findByText(message);
  };
  await say("failed", "The email to your contact could not be sent.");
  expect(text()).toMatch(/Nobody was contacted/);
  await say("sent", "The mail server accepted the email to your contact.");
  expect(text()).toMatch(/SheRoute cannot see whether somebody has read it/);
  expect(text()).not.toMatch(/SheRoute has told nobody/);
});

test("she can cancel a trip, and that is no arrival", async () => {
  const { press, server } = await openPage({ trip: trip({}) });
  await activeTrip();
  await press("Cancel this trip");
  await form();
  expect(server.sent.map(([path]) => path)).toEqual(["/api/trips/cancel"]);
});

test.each([
  ["behind", "2026-12-25T19:05:00Z"],
  ["ahead", "2026-12-25T17:05:00Z"],
])("a phone whose clock is one hour %s does not change the times", async (_, right) => {
  // The phone says 18:05 in both cases.
  const really = Date.parse(right);
  const at = (minutes: number) => utc(really + minutes * 60_000);
  const { press, server } = await openPage();
  await form();
  server.headers = { Date: new Date(really).toUTCString(), "Cache-Control": "no-store" };
  onTestFinished(async () => {
    // For the next tests, the two clocks are the same again. The header has whole seconds, and so has this time.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    server.headers = { Date: new Date(NOW).toUTCString(), "Cache-Control": "no-store" };
    await api.get("/api/trips/current", { account: ACCOUNT.id });
    vi.useRealTimers();
  });
  server.trip = trip({ expected_arrival: at(10) });
  await later(0);
  await activeTrip();
  expect(screen.getByRole("main").textContent).toContain("in 10 minutes");
  expect(screen.queryByRole("alert")).toBeNull();

  server.trip = trip({ expected_arrival: at(-10), status: "overdue" });
  await later(0);
  await screen.findByRole("alert");
  await press("Add 15 minutes");
  expect(server.sent[0]![1]).toEqual({ expected_arrival: new Date(really + 15 * 60_000).toISOString() });
});

// Who is signed in

test("a guest gets a reason to sign in and no form", async () => {
  const { main, text } = await openPage({ me: "guest" });
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(main().getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  expect(main().getByRole("link", { name: "Create an account" })).toBeDefined();
  expect(main().queryByRole("combobox")).toBeNull();
  // After a reload the page cannot know whether there is one.
  expect(text()).toContain("If you have an open trip, it goes on, and so does its link. Sign in to see it.");
});

test("a 401 during an active trip shows a sign-in prompt, and the same trip returns after signing in", async () => {
  const { go, main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  server.me = "guest";
  await press("I'm OK");
  expect(await main().findByRole("heading", { name: "You are signed out on this device" })).toBeDefined();
  expect(main().getByRole("alert").textContent).toMatch(/Your check-in was not saved/);
  expect(main().getByRole("link", { name: "Sign in" })).toBeDefined();
  await activeTrip(); // it is still on the screen
  expect(text()).toContain("Arrival at 18:30 today");
  expect(text()).toMatch(/still running/);
  expect(main().queryByRole("button", { name: "I'm OK" })).toBeNull();

  await go("/sign-in");
  server.me = ACCOUNT;
  await later(2);
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByRole("button", { name: "I'm OK" })).toBeDefined();
  expect(main().queryByRole("heading", { name: /signed out/ })).toBeNull();
});

/** The trip as a guest sees it: everything that was known, and nothing to press that would need the session. */
async function isShownToGuest({ main, text }: Pick<Awaited<ReturnType<typeof openPage>>, "main" | "text">) {
  await activeTrip();
  expect(main().getByRole("heading", { name: "You are signed out on this device" })).toBeDefined();
  expect(text()).toMatch(/still running, and its link still works\. Below is what we knew at 18:05/);
  expect(main().getByRole("link", { name: "Text message to Sana" })).toBeDefined();
  expect(main().queryByRole("button", { name: "I'm OK" })).toBeNull();
}

test("after a 401, Back from the sign-in page still shows the trip", async () => {
  const page = await startWithLink([SANA], "Sana", { browserHistory: true });
  const { main, press, router, server, user } = page;
  server.me = "guest";
  await press("I'm OK");
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await user.click(main().getByRole("link", { name: "Sign in" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/check-in"));
  await isShownToGuest(page);
});

test("a session that ends on another page does not take the trip away", async () => {
  const page = await startWithLink();
  const { go, main, press, server, text } = page;
  await go("/app/help");
  await endSession(server);
  await go("/app/check-in");
  await isShownToGuest(page);

  await press("Remove this from the screen");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  await go("/app/help");
  await go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|Sana|secret-1/);
});

test("the trip is gone after she signs out herself", async () => {
  const { go, main, press, server, text } = await startWithLink();
  await go("/app/settings");
  server.me = "guest";
  await press("Sign out");
  await go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|Sana|secret-1/);
});

test("the trip is gone for good when someone else signs in, also after that session has ended", async () => {
  const { go, main, server, text } = await startWithLink();
  await go("/app/help");
  await endSession(server);
  server.me = BILAL;
  await later(2);
  await screen.findByRole("link", { name: "Signed in as Bilal" });
  await endSession(server);
  await go("/app/check-in");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|Sana|secret-1/);
});

test.each([
  ["signed in", false],
  ["a guest", true],
])("a trip that she ended while leaving the page does not come back when she is %s", async (_, isGuest) => {
  const { go, main, press, server, text } = await openPage({ trip: trip(SHARED) });
  await activeTrip();
  const ended = hold(server, "/api/trips/complete");
  await press("I've arrived");
  await go("/app/help");
  await ended();
  if (isGuest) await endSession(server);
  await go("/app/check-in");
  if (isGuest) await main().findByRole("heading", { name: "Sign in to start a trip" });
  else await form();
  expect(text()).not.toMatch(/Your trip to Saddar|still running/);
});

test("the reminder also comes after the session has ended", async () => {
  const { main, server } = await openPage({ trip: trip() });
  await activeTrip();
  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await later(26);
  expect(main().getByRole("alert").textContent).toMatch(/Your arrival time has passed/);
});

test("while the account cannot be checked, the trip stays and says that it may be out of date", async () => {
  const { go, main, server, text } = await openPage({ trip: trip() });
  await activeTrip();
  server.me = "offline";
  await later(2);
  expect(await main().findByText(/may be out of date/)).toBeDefined();
  expect(text()).toMatch(/as it was at 18:05/);
  expect(text()).not.toMatch(/signed out/);
  await activeTrip();

  await go("/app/help"); // the trip is also there when she comes back
  await go("/app/check-in");
  await activeTrip();
  expect(main().getByText(/may be out of date/)).toBeDefined();

  server.me = ACCOUNT;
  fireEvent.click(main().getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(main().queryByText(/may be out of date/)).toBeNull());
});

test("a trip that cannot be refreshed is never from before the check-in that it shows", async () => {
  // The reply has its own time only in whole seconds, and the server can be a second late with it.
  const isLate = (seconds: number) =>
    noteServerTime(new Headers({ Date: utc(NOW - seconds * 1000), "Cache-Control": "no-store" }));
  isLate(1);
  onTestFinished(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    isLate(0); // for the next tests
    vi.useRealTimers();
  });
  const { main, server, text } = await openPage({ trip: trip({ last_checkin_at: utc(NOW + 200) }) });
  await activeTrip();
  expect(text()).toContain("Last check-in at 18:05");
  server.me = "offline";
  await later(2);
  await main().findByText(/may be out of date/);
  expect(text()).toContain("Your trip is shown as it was at 18:05");

  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  expect(text()).toContain("Below is what we knew at 18:05");
});

test("what she filled in survives a failed check, the end of the session and signing in again", async () => {
  const { chooseSaddar, go, main, server, tick, typeTime } = await openPage({ contacts: [SANA] });
  await chooseSaddar();
  typeTime("20:30");
  await tick(SHARE);
  const isFilledIn = () => {
    expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Saddar");
    expect(main().getByLabelText<HTMLInputElement>(/When do you expect to arrive/).value).toBe("20:30");
    expect(main().getByRole<HTMLInputElement>("checkbox", { name: SHARE }).checked).toBe(true);
  };
  server.me = "offline";
  await later(2);
  await main().findByText(/could not check your account/);
  isFilledIn();
  await go("/app/help"); // the form is also there when she comes back
  await go("/app/check-in");
  await form();
  isFilledIn();
  server.me = ACCOUNT;
  fireEvent.click(main().getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(main().queryByText(/could not check your account/)).toBeNull());
  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  isFilledIn();

  await go("/sign-in");
  server.me = ACCOUNT;
  await later(2);
  await go("/app/check-in");
  await form();
  isFilledIn();
});

test("nothing of the first person remains when someone else signs in", async () => {
  const { chooseSaddar, go, main, server, tick, typeTime } = await openPage();
  await chooseSaddar();
  typeTime("20:30");
  await tick(SHARE);
  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  server.me = BILAL;
  await later(2);
  await form();
  const isEmpty = () => {
    expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("");
    expect(main().getByLabelText<HTMLInputElement>(/When do you expect to arrive/).value).toBe("");
    expect(main().getByRole<HTMLInputElement>("checkbox", { name: SHARE }).checked).toBe(false);
  };
  await waitFor(isEmpty);
  await go("/app/settings");
  await go("/app/check-in");
  await form();
  isEmpty();
});

test("the trip and the link of the first person are not shown to someone else", async () => {
  const { main, server, text } = await startWithLink();
  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  expect(text()).toContain("secret-1"); // she can still send it
  server.me = BILAL;
  await later(2);
  await form();
  expect(text()).not.toMatch(/Saddar|Sana|secret-1/);
});

test("on a shared phone, she can take the trip off the screen after the session has ended", async () => {
  const { main, press, server, text } = await startWithLink();
  await endSession(server);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await press("Remove this from the screen");
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  expect(text()).not.toMatch(/Saddar|secret-1/);
});

test("a first load that fails does not say that there is no trip", async () => {
  const server = stubServer({ trip: trip() });
  server.instead = (path) => (path === "/api/trips/current" ? refuse(500, "server_error", "Something broke.") : undefined);
  const page = tools(renderApp("/app/check-in"));
  expect((await page.main().findByRole("alert")).textContent).toMatch(/could not look for an open trip/);
  expect(page.main().queryByRole("heading", { name: "Start a trip" })).toBeNull();
  server.instead = () => undefined;
  await page.press("Try again");
  await activeTrip();
});

// "Try again" goes away with the focus

const pageHeading = () => screen.getByRole("heading", { level: 1, name: "Safety Check-in" });

test.each(WAYS_TO_LOAD_AGAIN)("the first load: the focus goes to the heading of the page when %s", async (_, loadAgain) => {
  const server = stubServer({ trip: trip() });
  server.instead = (path) => (path === "/api/trips/current" ? brokenServer() : undefined);
  const { main } = tools(renderApp("/app/check-in"));
  const button = await main().findByRole("button", { name: "Try again" });
  const release = hold(server, "/api/trips/current");
  await loadAgain(button);
  await waitFor(() => expect(document.activeElement).toBe(pageHeading()));
  expect(main().getByRole("status").textContent).toBe("Loading your trip");
  await release();
  await activeTrip();
  expect(document.activeElement).toBe(pageHeading());
});

test.each(WAYS_TO_LOAD_AGAIN)("the account: the focus goes to the heading of the page when %s", async (_, loadAgain) => {
  const { main, server } = await openPage({ me: "offline" });
  const button = await main().findByRole("button", { name: "Try again" });
  server.me = ACCOUNT;
  await loadAgain(button);
  await form();
  expect(document.activeElement).toBe(pageHeading());
});

test.each(WAYS_TO_LOAD_AGAIN)("an old trip: the focus goes to the heading of the page when %s", async (_, loadAgain) => {
  const { main, server } = await openPage({ trip: trip() });
  await activeTrip();
  server.instead = noReload;
  await later(1);
  const button = await main().findByRole("button", { name: "Try again" });
  server.instead = () => undefined;
  await loadAgain(button);
  await waitFor(() => expect(button.isConnected).toBe(false));
  await waitFor(() => expect(document.activeElement).toBe(pageHeading()));
});

test("“Try again” finds that the session is over: the focus goes to the words that say so", async () => {
  const { main, press, server } = await openPage({ trip: trip() });
  await activeTrip();
  server.instead = noReload;
  await later(1);
  await main().findByRole("button", { name: "Try again" });
  server.instead = () => undefined;
  server.me = "guest";
  await press("Try again");
  const heading = await main().findByRole("heading", { name: "You are signed out on this device" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
});

// From SafeRoute

const FROM_ROUTE = { destination: { name: "Qissa Khwani", lat: 53.809, lon: -1.48 } };

test("a destination from SafeRoute is filled in, and stays out of the address and the history", async () => {
  const server = stubServer();
  const app = renderApp("/app/settings");
  await screen.findByRole("heading", { level: 1 });
  const { go, main, press, typeTime } = tools(app);
  await go("/app/check-in", FROM_ROUTE);
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Qissa Khwani");
  await waitFor(() => expect(app.router.state.location.state).toBeNull());
  expect(app.router.state.location.search + app.router.state.location.hash).toBe("");
  typeTime("18:30");
  await press("Start trip");
  await screen.findByRole("heading", { name: "Your trip to Qissa Khwani" });
  expect(server.sent[0]![1]).toMatchObject({ destination_name: "Qissa Khwani", destination: { lat: 53.809, lon: -1.48 } });
});

test.each([
  { destination: { name: "Islamabad", lat: 33.68, lon: 73.04 } }, // SheRoute does not cover it
  { destination: { name: " ", lat: 53.8, lon: -1.55 } },
  { destination: { name: "Saddar", lat: "34", lon: -1.55 } },
  { destination: null },
  "Saddar",
])("a destination that makes no sense is left out: %j", async (state) => {
  stubServer();
  const app = renderApp("/app/settings");
  await screen.findByRole("heading", { level: 1 });
  const { go, main } = tools(app);
  await go("/app/check-in", state);
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("");
});

test("a destination from SafeRoute waits while a trip is open", async () => {
  stubServer({ trip: trip() });
  const app = renderApp("/app/settings");
  await screen.findByRole("heading", { level: 1 });
  const { go, main, press, text } = tools(app);
  await go("/app/check-in", FROM_ROUTE);
  await activeTrip();
  expect(text()).toMatch(/You can start a trip to Qissa Khwani after you end this one/);
  await press("I've arrived");
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Qissa Khwani");
});

test.each([
  [["on the page"]],
  [["in the header"]],
  [["in the header", "on the page"]], // she goes back in between
  [["on the page", "in the header"]],
])("a guest keeps the destination while she signs in with the link %j", async (links) => {
  const server = stubServer({ me: "guest" });
  const app = renderApp("/app/settings");
  await screen.findByRole("heading", { level: 1 });
  const { go, main } = tools(app);
  await go("/app/check-in", FROM_ROUTE);
  for (const [i, link] of links.entries()) {
    if (i > 0) await act(() => app.router.navigate(-1));
    await main().findByRole("heading", { name: "Sign in to start a trip" });
    expect(main().getByText(/Your destination, .* is filled in after you sign in here/).textContent).toContain("Qissa Khwani");
    const onThePage = main().getByRole("link", { name: "Sign in" });
    const [inTheHeader] = screen.getAllByRole("link", { name: "Sign in" }).filter((one) => one !== onThePage);
    await app.user.click(link === "on the page" ? onThePage : inTheHeader!);
    await waitFor(() => expect(app.router.state.location.pathname).toBe("/sign-in"));
  }
  server.me = ACCOUNT;
  await later(2);
  await go("/app/check-in");
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("Qissa Khwani");
});

test("a guest who goes away without signing in leaves nothing for the next person", async () => {
  const server = stubServer({ me: "guest" });
  const app = renderApp("/app/settings");
  await screen.findByRole("heading", { level: 1 });
  const { go, main } = tools(app);
  await go("/app/check-in", FROM_ROUTE);
  await main().findByRole("heading", { name: "Sign in to start a trip" });
  await go("/sign-in");
  server.me = BILAL;
  await later(2);
  await go("/app/check-in");
  await form();
  expect(main().getByRole<HTMLInputElement>("combobox", { name: "Where are you going?" }).value).toBe("");
});
