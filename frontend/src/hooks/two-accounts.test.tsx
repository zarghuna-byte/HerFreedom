import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { herSummary } from "../pages/CommandCenter/fixtures";
import { signInRequired, stubServer } from "../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp } from "../test-utils";
import type { Account } from "./useMe";

// Amina's page is open. Bushra signs in in another tab or window of the same browser, and this page does not know it.

const BUSHRA: Account = { ...ACCOUNT, id: "account-2", email: "bushra@example.com", display_name: "Bushra" };
const NOT_DONE = /Another account has signed in here\. Something that was pressed .* was not done\./;
const REASON = "Another account is signed in on this device now. To go on with your own, please sign in again.";

const tripTo = (destination_name: string, id: string) => ({
  id,
  destination_name,
  destination: { lat: 53.802, lon: -1.51 },
  expected_arrival: new Date(Date.now() + 25 * 60_000).toISOString(),
  status: "active" as const,
  share_enabled: true,
  share_location: false,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: new Date(Date.now() - 5 * 60_000).toISOString(),
  last_checkin_at: null as string | null,
  last_location: null,
});

beforeEach(() => {
  localStorage.clear();
  return () => vi.restoreAllMocks();
});

const text = () => document.body.textContent!;
const main = () => within(screen.getByRole("main"));
const nameOnPage = (name: string) => screen.findAllByRole("link", { name: `Signed in as ${name}` });
const tripOf = (place: string) => screen.findByRole("heading", { name: `Your trip to ${place}` });
async function goTo(page: string) {
  await userEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: page }));
  await screen.findByRole("heading", { level: 1, name: page === "Dashboard" ? /^Welcome/ : page });
}
/** Long enough for anything that would still happen. */
const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

/** The app of Amina, who is on her way to Saddar. Bushra is on her way to Hayatabad. */
async function openApp(path: string) {
  const trips = { [ACCOUNT.id]: tripTo("Saddar", "trip-1"), [BUSHRA.id]: tripTo("Hayatabad", "trip-2") };
  const server = stubServer(ACCOUNT);
  /** For the person who has the session, like the real server. */
  const answerFor = (answer: (id: string, body: never) => unknown) => (body: never) =>
    server.account ? answer(server.account.id, body) : signInRequired();
  const change = (values: Partial<ReturnType<typeof tripTo>>) =>
    answerFor((id) => (trips[id] = { ...trips[id]!, ...values }));
  server.answers = {
    "GET /api/contacts": answerFor(() => []),
    "GET /api/trips/current": answerFor((id) => trips[id]),
    "GET /api/dashboard/summary": answerFor((id) =>
      herSummary({ account_id: id, current_trip: { ...trips[id]!, late: false } }),
    ),
    "POST /api/trips/checkin": change({ last_checkin_at: new Date().toISOString() }),
    "POST /api/trips/stop-sharing": change({ share_enabled: false }),
    "POST /api/trips/share": answerFor((id) => {
      trips[id] = { ...trips[id]!, share_enabled: true, shared_since: new Date().toISOString() };
      return { ...trips[id], share_url: "http://localhost:8010/t/secret-1" };
    }),
    "PATCH /api/account/preferences": answerFor((_, body) => (server.account = { ...server.account!, ...(body as object) })),
    "POST /api/auth/logout": () => void (server.account = null),
  };

  /** Requests that are still on their way to the server. */
  const slow = new Map<string, Promise<void>>();
  const network = { isGone: false };
  /** The last request of each kind, and for which account it said to be. */
  const askedFor = new Map<string, string | null>();
  const arrive = window.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    askedFor.set(`${init?.method ?? "GET"} ${url}`, new Headers(init?.headers).get("X-SheRoute-Account"));
    if (network.isGone) throw new TypeError("Failed to fetch");
    await slow.get(`${init?.method ?? "GET"} ${url}`);
    return arrive(url, init);
  });

  /** Whether her name was ever on the screen together with the trip of the other one. */
  const mixed: string[] = [];
  const look = new MutationObserver(() => {
    if (/Signed in as\s*Amina/.test(text()) && text().includes("Hayatabad")) mixed.push(text());
    if (/Signed in as\s*Bushra/.test(text()) && text().includes("Saddar")) mixed.push(text());
  });
  look.observe(document, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => look.disconnect());

  const { user } = renderApp(path);
  await nameOnPage("Amina");
  return {
    server,
    trips,
    askedFor,
    mixed,
    network,
    user,
    press: async (name: string) => user.click(await main().findByRole("button", { name })),
    bushraSignsIn: () => void (server.account = BUSHRA),
    /** `request` does not reach the server before the returned function is called. */
    delay(request: string) {
      let release!: () => void;
      slow.set(request, new Promise((resolve) => (release = resolve)));
      return () => act(async () => (slow.delete(request), release()));
    },
    /** The server has done what was asked, and the answer waits for the returned function. */
    holdAnswer(request: string) {
      const answer = server.answers[request]!;
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      server.answers[request] = async (body) => {
        const reply = answer(body);
        await released;
        return reply;
      };
      return () => act(async () => release());
    },
    count: (request: string) => server.sent.filter((sent) => sent.request === request).length,
  };
}

async function openCheckIn() {
  const app = await openApp("/app/check-in");
  await tripOf("Saddar");
  return app;
}

test("the trip of the person who signed in elsewhere is never under the name of the person before", async () => {
  const { bushraSignsIn, delay, mixed } = await openCheckIn();
  bushraSignsIn();
  const checked = delay("GET /api/auth/me"); // the trip is there before the answer who is signed in
  await comeBackToTheTab();
  await aMoment();
  expect(mixed).toEqual([]);
  await screen.findByText(new RegExp(REASON));
  expect(text()).toMatch(/Your trip to Saddar/);
  await checked();
  await tripOf("Hayatabad");
  await nameOnPage("Bushra");
  expect(text()).not.toContain(REASON);
  expect(text()).not.toMatch(NOT_DONE); // nobody has pressed anything
  expect(mixed).toEqual([]);
});

test("a request that was on its way when someone else signed in brings nothing of hers", async () => {
  const { bushraSignsIn, delay, mixed } = await openCheckIn();
  const arrives = delay("GET /api/trips/current");
  await comeBackToTheTab();
  await aMoment(); // the check of the account is done, and it was still Amina
  bushraSignsIn();
  await arrives();
  await aMoment();
  expect(mixed).toEqual([]);
  await tripOf("Hayatabad"); // the page has checked the account again by itself
  await nameOnPage("Bushra");
  expect(mixed).toEqual([]);
});

test("a press for one person never becomes one for the other, and the page changes to who is signed in", async () => {
  const { bushraSignsIn, count, mixed, press, trips } = await openCheckIn();
  bushraSignsIn();
  await press("I'm OK");
  await aMoment();
  expect(Object.values(trips).map((trip) => trip.last_checkin_at)).toEqual([null, null]);
  await tripOf("Hayatabad");
  await nameOnPage("Bushra");
  expect(count("POST /api/trips/checkin")).toBe(1);
  expect(text()).toMatch(/No check-in yet/);
  expect(mixed).toEqual([]);
});

test("a press that waits for its turn stays one of the person who pressed", async () => {
  const { bushraSignsIn, count, holdAnswer, press, trips } = await openCheckIn();
  const answered = holdAnswer("POST /api/trips/checkin");
  await press("Add 15 minutes");
  await press("I'm OK"); // behind the other one
  bushraSignsIn();
  await comeBackToTheTab();
  await tripOf("Hayatabad");
  await answered();
  await waitFor(() => expect(count("POST /api/trips/checkin")).toBe(2));
  await aMoment();
  expect(trips[BUSHRA.id]!.last_checkin_at).toBeNull();
  expect(text()).toMatch(/No check-in yet/);
});

test("the page of the person before does not load the trip of the next one under her name", async () => {
  const { askedFor, bushraSignsIn, count, delay, holdAnswer, mixed, network, press, server } = await openCheckIn();
  const answered = holdAnswer("POST /api/trips/checkin");
  await press("Add 15 minutes");
  await press("I'm OK"); // behind the other one
  bushraSignsIn();
  await comeBackToTheTab();
  await tripOf("Hayatabad");
  await answered();
  await waitFor(() => expect(count("POST /api/trips/checkin")).toBe(2));
  await aMoment(); // the second press has failed, and the page that is gone has asked for the trip again
  expect(askedFor.get("GET /api/trips/current")).toBe(ACCOUNT.id);
  expect(askedFor.get("GET /api/contacts")).toBe(ACCOUNT.id);

  await goTo("Nearby Help");
  network.isGone = true;
  await comeBackToTheTab();
  await goTo("Safety Check-in");
  await screen.findByText("We could not check your account");
  expect(text()).not.toMatch(/Saddar/);

  server.account = ACCOUNT; // Amina signs in again in the other tab
  network.isGone = false;
  const loaded = delay("GET /api/trips/current");
  await comeBackToTheTab();
  await nameOnPage("Amina");
  await aMoment();
  expect(mixed).toEqual([]);
  await loaded();
  await tripOf("Saddar");
  expect(mixed).toEqual([]);
});

test("the second step of “Make a new link” gives no link to the trip of the other person", async () => {
  const { bushraSignsIn, count, holdAnswer, press, trips } = await openCheckIn();
  trips[BUSHRA.id]!.share_enabled = false;
  const stopped = holdAnswer("POST /api/trips/stop-sharing");
  await press("Make a new link");
  bushraSignsIn();
  await comeBackToTheTab();
  await tripOf("Hayatabad");
  await stopped();
  await waitFor(() => expect(count("POST /api/trips/share")).toBe(1));
  await aMoment();
  expect(trips[BUSHRA.id]!.share_enabled).toBe(false);
  expect(text()).not.toMatch(/new link\./);
});

test("a stop that goes out at once does not end the link of the other person", async () => {
  const { bushraSignsIn, count, delay, press, trips } = await openCheckIn();
  const arrives = delay("POST /api/trips/checkin");
  await press("I'm OK");
  bushraSignsIn();
  await press("Stop sharing");
  await aMoment();
  expect(trips[BUSHRA.id]!.share_enabled).toBe(true);
  await arrives();
  await waitFor(() => expect(count("POST /api/trips/stop-sharing")).toBe(2));
  await tripOf("Hayatabad");
  expect(trips[BUSHRA.id]!.share_enabled).toBe(true);
});

test("a stop that did not count is still said on the page of the next person, until it is closed", async () => {
  const { bushraSignsIn, press, server, trips } = await openCheckIn();
  trips[BUSHRA.id]!.share_enabled = false;
  bushraSignsIn();
  await press("Stop sharing");
  await tripOf("Hayatabad");
  expect(text()).toContain("Nobody can see this trip, because it has no link."); // that is about Bushra's
  const notice = (await screen.findByText(NOT_DONE)).closest("[role=alert]")!;
  expect(notice.textContent).toMatch(/A trip link of that account may still work\. Sign in to that account to do it again\.$/);
  expect(notice.textContent).not.toMatch(/Amina|Bushra|Saddar|Hayatabad/);

  await goTo("Nearby Help");
  expect(screen.getByText(NOT_DONE)).toBeDefined();
  server.account = ACCOUNT;
  await comeBackToTheTab();
  await nameOnPage("Amina");
  expect(screen.getByText(NOT_DONE)).toBeDefined();

  await userEvent.click(screen.getByRole("button", { name: "Close this message" }));
  expect(screen.queryByText(NOT_DONE)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a check-in that did not count is still said when the next person has no trip", async () => {
  const { bushraSignsIn, press, server } = await openCheckIn();
  server.answers["GET /api/trips/current"] = () => Response.json(null);
  bushraSignsIn();
  await press("I'm OK");
  await nameOnPage("Bushra");
  await main().findByRole("button", { name: "Start trip" });
  expect(screen.getByText(NOT_DONE).textContent).not.toMatch(/link/);
});

test.each([
  ["Stop sharing", "I'm OK"],
  ["I'm OK", "I've arrived"],
])("“%s” and “%s” did not count, and one would have ended the link: the message says so", async (first, second) => {
  const { bushraSignsIn, delay, press } = await openCheckIn();
  bushraSignsIn();
  const checked = delay("GET /api/auth/me"); // it is still the page of Amina at the second press
  await press(first);
  await press(second);
  await checked();
  await nameOnPage("Bushra");
  expect((await screen.findByText(NOT_DONE)).textContent).toMatch(/A trip link of that account may still work\./);
});

test("while the account cannot be checked, the page keeps her trip and says in plain words what is wrong", async () => {
  const { bushraSignsIn, mixed, press, server } = await openCheckIn();
  bushraSignsIn();
  server.offline = true;
  await press("I'm OK");
  await screen.findByText(`Your check-in was not saved. ${REASON}`);
  await aMoment();
  await tripOf("Saddar");
  expect(text()).not.toMatch(/409|account_changed/);
  expect(mixed).toEqual([]);
});

test("the Command Center asks for the person whom it shows, and brings nothing of the other one", async () => {
  const { askedFor, bushraSignsIn, count, delay, mixed } = await openApp("/app");
  await tripOf("Saddar");
  const arrives = delay("GET /api/dashboard/summary");
  const checked = delay("GET /api/auth/me");
  await comeBackToTheTab();
  bushraSignsIn(); // the request about the numbers and the trip is on its way
  await arrives();
  await screen.findByText(new RegExp(REASON));
  expect(count("GET /api/dashboard/summary")).toBe(2);
  expect(askedFor.get("GET /api/dashboard/summary")).toBe(ACCOUNT.id);
  await tripOf("Saddar");
  await checked();
  await tripOf("Hayatabad");
  await nameOnPage("Bushra");
  expect(askedFor.get("GET /api/dashboard/summary")).toBe(BUSHRA.id);
  expect(text()).not.toContain(REASON);
  expect(mixed).toEqual([]);
});

test("the Dashboard remembers no trip of the next person for the one before", async () => {
  const { bushraSignsIn, delay, mixed, network, server } = await openApp("/app");
  await tripOf("Saddar");
  bushraSignsIn();
  await comeBackToTheTab();
  await tripOf("Hayatabad");
  await goTo("Nearby Help");
  network.isGone = true;
  await comeBackToTheTab();
  await goTo("Dashboard");
  await screen.findByText("The newest reports did not load");

  server.account = ACCOUNT; // Amina signs in again in the other tab
  network.isGone = false;
  const loaded = delay("GET /api/dashboard/summary");
  await comeBackToTheTab();
  await nameOnPage("Amina");
  await aMoment();
  expect(text()).not.toContain("Hayatabad");
  await loaded();
  await tripOf("Saddar");
  expect(mixed).toEqual([]);
});

test("a choice in Settings does not count for the other person", async () => {
  const { bushraSignsIn, count, server, user } = await openApp("/app/settings");
  const choice = await main().findByRole("checkbox", { name: /^Keep my recent routes/ });
  bushraSignsIn();
  await user.click(choice);
  await aMoment();
  expect(server.account).toEqual(BUSHRA);
  await nameOnPage("Bushra");
  expect(count("PATCH /api/account/preferences")).toBe(1);
});

test("signing out on the page of the person before works, and nobody is signed in here then", async () => {
  const { bushraSignsIn, press, server } = await openApp("/app/settings");
  await main().findByRole("button", { name: "Sign out" });
  bushraSignsIn();
  await press("Sign out");
  await screen.findByText("You are signed out on this device");
  expect(server.account).toBeNull();
  expect(text()).not.toMatch(/You may still be signed in/);
  expect(text()).not.toContain(REASON);
});
