import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import { failure, signInRequired, stubServer } from "../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp } from "../test-utils";
import type { Account } from "./useMe";

// Two tabs of one browser: Settings in the first one, and Check-in with an open trip in the second one.

const BUSHRA: Account = { ...ACCOUNT, id: "account-2", email: "bushra@example.com", display_name: "Bushra" };

const tripTo = (destination_name: string, id: string) => ({
  id,
  destination_name,
  destination: { lat: 34.002, lon: 71.54 },
  expected_arrival: new Date(Date.now() + 25 * 60_000).toISOString(),
  status: "active",
  share_enabled: true,
  share_location: false,
  notify_contact: false,
  contact_id: "contact-1",
  demo_notification: null,
  shared_since: new Date(Date.now() - 5 * 60_000).toISOString(),
  last_checkin_at: null,
  last_location: null,
});
const TRIPS = { [ACCOUNT.id]: tripTo("Saddar", "trip-1"), [BUSHRA.id]: tripTo("Hayatabad", "trip-2") };

beforeEach(() => localStorage.clear());

const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const goesOffline = () => {
  throw new TypeError("Failed to fetch");
};
/** What waits for `passed` goes on after `open`. */
function gate() {
  let open!: () => void;
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { passed, open: () => act(async () => open()) };
}

/** `second` is who has signed in in the browser before the second tab opens. */
async function openTwoTabs({ second = ACCOUNT, path = "/app/check-in" } = {}) {
  const server = stubServer(ACCOUNT);
  const whenSignedIn = (answer: (id: string) => unknown) => () =>
    server.account ? answer(server.account.id) : signInRequired();
  const endsSession = () => void (server.account = null);
  server.answers = {
    "GET /api/contacts": whenSignedIn(() => [{ id: "contact-1", name: "Sana", phone: "+923012345678" }]),
    "GET /api/trips/current": whenSignedIn((id) => TRIPS[id]),
    "POST /api/trips/checkin": whenSignedIn((id) => TRIPS[id]),
    "POST /api/trips/stop-sharing": whenSignedIn((id) => ({ ...TRIPS[id]!, share_enabled: false })),
    "POST /api/auth/logout": endsSession,
    "DELETE /api/account": endsSession,
  };
  const firstApp = renderApp("/app/settings");
  const first = within(firstApp.container);
  await first.findByRole("button", { name: "Sign out" });
  await aMoment(); // a request of this page that is still on its way would tell it who has signed in now
  server.account = second;
  const { container } = renderApp(path);
  const checkIn = within(container);
  const place = TRIPS[second.id]!.destination_name;
  if (path === "/app/check-in") await checkIn.findByRole("heading", { name: `Your trip to ${place}` });
  const text = () => container.textContent!;
  return {
    server,
    first,
    checkIn,
    text,
    closeFirst: () => firstApp.unmount(),
    signOut: () => userEvent.click(first.getByRole("button", { name: "Sign out" })),
    async deleteAccount() {
      await userEvent.click(first.getByRole("button", { name: "Delete my account" }));
      const dialog = within(screen.getByRole("dialog"));
      await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
      await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
    },
    async sessionEndsByItself() {
      server.account = null;
      await comeBackToTheTab();
      await checkIn.findByRole("heading", { name: "You are signed out on this device" });
    },
    pressInCheckIn: (name: string) => userEvent.click(checkIn.getByRole("button", { name })),
    signedOutText: () => checkIn.findByRole("heading", { name: "You are signed out on this device" }),
    tripIsThere: () => expect(text()).toContain(`Your trip to ${place}`),
    nothingOfHersIsHere: () => expect(text()).not.toMatch(/Amina|amina@|Saddar|Sana|Arrival at|link still works/),
    count: (request: string) => server.sent.filter((sent) => sent.request === request).length,
  };
}

test("signing out in one tab takes her trip off the screen in the other one", async () => {
  const { nothingOfHersIsHere, signedOutText, signOut } = await openTwoTabs();
  await signOut();
  await signedOutText();
  nothingOfHersIsHere();
  await comeBackToTheTab();
  await aMoment();
  nothingOfHersIsHere();
});

test("deleting the account in one tab takes her trip off the screen in the other one", async () => {
  const { deleteAccount, nothingOfHersIsHere, signedOutText } = await openTwoTabs();
  await deleteAccount();
  await signedOutText();
  nothingOfHersIsHere();
});

test("a session that ends without a sign-out leaves the trip on the screen", async () => {
  const { checkIn, sessionEndsByItself, tripIsThere } = await openTwoTabs();
  await sessionEndsByItself();
  tripIsThere();
  expect(checkIn.getByText(/Your trip is still running/)).toBeDefined();
});

test("signing out in one tab takes her name, her address and her contacts out of Settings in the other one", async () => {
  const { checkIn, count, nothingOfHersIsHere, server, signedOutText, signOut } = await openTwoTabs({
    path: "/app/settings",
  });
  await checkIn.findAllByText("Sana");
  server.answers["POST /api/auth/logout"] = () => {
    server.answers = {}; // right after it the network is gone, and nobody can ask who is signed in
    server.offline = true;
  };
  const asked = count("GET /api/contacts");
  await signOut();
  await signedOutText();
  nothingOfHersIsHere();
  expect(count("GET /api/contacts")).toBe(asked);
});

test.each([
  ["comes", () => undefined],
  ["is lost", goesOffline],
])("the other tab sees the session end while the sign-out runs: when the reply %s, the trip goes", async (_, reply) => {
  const { count, nothingOfHersIsHere, server, signedOutText, signOut, tripIsThere } = await openTwoTabs();
  const arrives = gate();
  const replies = gate();
  server.answers["POST /api/auth/logout"] = async () => {
    await arrives.passed;
    server.account = null;
    await replies.passed;
    return reply();
  };
  await signOut();
  await waitFor(() => expect(count("GET /api/trips/current")).toBe(2)); // she is still signed in
  await waitFor(tripIsThere);
  await arrives.open();
  await comeBackToTheTab();
  await signedOutText();
  nothingOfHersIsHere(); // it does not wait for the reply: the first tab can be closed, and then nobody tells it
  await replies.open();
  await aMoment();
  nothingOfHersIsHere();
});

/** What she does in the first tab, and the request of it. */
const LEAVING = [
  { what: "Sign out", request: "POST /api/auth/logout", press: "signOut" },
  { what: "Delete account", request: "DELETE /api/account", press: "deleteAccount" },
] as const;

test.each(LEAVING)("$what, and the first tab is closed before the answer: the trip goes when the session ends", async (one) => {
  const tabs = await openTwoTabs();
  const arrives = gate();
  tabs.server.answers[one.request] = async () => {
    await arrives.passed;
    tabs.server.account = null;
  };
  await tabs[one.press]();
  await aMoment();
  await waitFor(tabs.tripIsThere); // she is still signed in
  tabs.closeFirst();
  await arrives.open();
  await comeBackToTheTab();
  await tabs.signedOutText();
  tabs.nothingOfHersIsHere();

  tabs.server.account = ACCOUNT; // she signs in again
  await comeBackToTheTab();
  await waitFor(tabs.tripIsThere);
  await tabs.sessionEndsByItself();
  tabs.tripIsThere();
});

test.each(LEAVING)("$what that the server refuses: a session that ends by itself later leaves the trip", async (one) => {
  const tabs = await openTwoTabs();
  tabs.server.answers[one.request] = () => failure(429, "rate_limited", "Please wait a little.");
  await tabs[one.press]();
  await screen.findByText(/Please wait a little/);
  await aMoment();
  await waitFor(tabs.tripIsThere);
  await tabs.sessionEndsByItself();
  tabs.tripIsThere();
});

type Tabs = Awaited<ReturnType<typeof openTwoTabs>>;
const wrongPassword = () => failure(403, "not_allowed", "That password is not right. Your account was not deleted.");

test.each<[string, (tabs: Tabs) => Promise<void>]>([
  [
    "a sign-out is refused, and the check after it gets lost",
    async ({ server, signOut }) => {
      server.answers["POST /api/auth/logout"] = () => failure(429, "rate_limited", "Please wait a little.");
      server.offline = true;
      await signOut();
    },
  ],
  [
    "the password for the deletion is wrong, and the check after it gets lost",
    async ({ deleteAccount, server }) => {
      server.answers["DELETE /api/account"] = wrongPassword;
      server.offline = true;
      await deleteAccount();
    },
  ],
  [
    "there is no network when she signs out",
    async ({ server, signOut }) => {
      server.answers["POST /api/auth/logout"] = goesOffline;
      server.offline = true;
      await signOut();
    },
  ],
  [
    "the password for the deletion is wrong, and the first tab is closed before the answer",
    async ({ closeFirst, deleteAccount, server }) => {
      const answers = gate();
      server.answers["DELETE /api/account"] = () => answers.passed.then(wrongPassword);
      await deleteAccount();
      closeFirst();
      await answers.open();
    },
  ],
  [
    "the first tab is closed, and she signs in again before the other tab asks",
    async ({ closeFirst, server, signOut, tripIsThere }) => {
      const arrives = gate();
      server.answers["POST /api/auth/logout"] = () => arrives.passed.then(() => void (server.account = null));
      await signOut();
      await waitFor(tripIsThere);
      closeFirst();
      await arrives.open();
      server.account = ACCOUNT;
    },
  ],
])("%s: a session that ends by itself later leaves the trip", async (_, press) => {
  const tabs = await openTwoTabs();
  await press(tabs);
  await aMoment();
  tabs.server.offline = false;
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + 16_000); // no request takes that long, so nothing of that press can still happen
  await comeBackToTheTab(); // she is still signed in
  await waitFor(tabs.tripIsThere);
  await tabs.sessionEndsByItself();
  tabs.tripIsThere();
});

test("somebody else signs in before the other tab asks: the trip of that person stays when her session ends by itself", async () => {
  const { checkIn, closeFirst, server, sessionEndsByItself, signOut, text, tripIsThere } = await openTwoTabs();
  server.answers["POST /api/auth/logout"] = () => gate().passed;
  await signOut();
  await waitFor(tripIsThere);
  closeFirst();
  server.account = BUSHRA;
  await comeBackToTheTab();
  await checkIn.findByRole("heading", { name: "Your trip to Hayatabad" });
  await sessionEndsByItself();
  expect(text()).toContain("Your trip to Hayatabad");
});

test("she signs out again while the tabs still ask about the first try: the second one counts", async () => {
  const { closeFirst, first, nothingOfHersIsHere, server, signedOutText, signOut, tripIsThere } = await openTwoTabs();
  const answer = window.fetch;
  const slow = gate();
  let checks = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const reply = await answer(url, init);
    if (url === "/api/auth/me" && ++checks) await slow.passed;
    return reply;
  });
  server.answers["POST /api/auth/logout"] = () => failure(429, "rate_limited", "Please wait a little.");
  await signOut();
  await first.findByText(/Please wait a little/);
  await waitFor(() => expect(checks).toBe(2)); // one of each tab
  const arrives = gate();
  server.answers["POST /api/auth/logout"] = () => arrives.passed.then(() => void (server.account = null));
  await signOut();
  await waitFor(tripIsThere);
  closeFirst();
  await slow.open();
  await aMoment();
  await arrives.open();
  await comeBackToTheTab();
  await signedOutText();
  nothingOfHersIsHere();
});

test.each(LEAVING)("$what: the browser sends it also when the tab is closed right after the press", async (one) => {
  const tabs = await openTwoTabs();
  const fetches = vi.spyOn(window, "fetch");
  await tabs[one.press]();
  await tabs.signedOutText();
  const staysAlive = fetches.mock.calls.filter(([, init]) => init?.keepalive);
  expect(staysAlive.map(([url, init]) => `${init!.method} ${url as string}`)).toEqual([one.request]);
});

test.each(LEAVING)("$what, and the reply is lost: both tabs find out that she is signed out", async (one) => {
  const tabs = await openTwoTabs({ path: "/app/help" }); // a page that asks for nothing of hers
  await tabs.checkIn.findAllByRole("link", { name: "Signed in as Amina" });
  tabs.server.answers[one.request] = () => {
    tabs.server.account = null;
    return goesOffline();
  };
  await tabs[one.press]();
  await tabs.first.findByRole("heading", { name: "You are signed out on this device" });
  await waitFor(tabs.nothingOfHersIsHere);
});

test("a sign-out that never arrived: the other tab asks again and goes on", async () => {
  const { checkIn, count, server, sessionEndsByItself, signOut, text, tripIsThere } = await openTwoTabs();
  server.answers["POST /api/auth/logout"] = goesOffline;
  await signOut();
  await waitFor(() => expect(count("GET /api/trips/current")).toBeGreaterThan(1));
  await waitFor(tripIsThere);
  await aMoment();
  tripIsThere();
  expect(checkIn.getByRole("button", { name: "I'm OK" })).toBeDefined();
  expect(text()).not.toMatch(/signed out/);
  await sessionEndsByItself(); // later
  tripIsThere();
});

test("no reply to a sign-out, and nobody can say who is signed in: when the server does it later, the trip goes", async () => {
  const { nothingOfHersIsHere, server, signedOutText, signOut, tripIsThere } = await openTwoTabs();
  server.answers["POST /api/auth/logout"] = goesOffline;
  server.offline = true;
  await signOut();
  await aMoment();
  await waitFor(tripIsThere); // that request still got through
  server.offline = false;
  server.account = null;
  await comeBackToTheTab();
  await signedOutText();
  nothingOfHersIsHere();
});

test("a sign-out without a network, when the other tab could not check the account: it says so, and can try again", async () => {
  const { checkIn, nothingOfHersIsHere, server, signOut, text, tripIsThere } = await openTwoTabs();
  const { answers } = server;
  server.offline = true;
  server.answers = {};
  await comeBackToTheTab();
  await checkIn.findByText("We could not check your account");
  await signOut();
  await checkIn.findByText("We could not look for an open trip");
  nothingOfHersIsHere();

  server.offline = false;
  server.answers = answers;
  await userEvent.click(within(checkIn.getByRole("main")).getByRole("button", { name: "Try again" }));
  await waitFor(tripIsThere);
  expect(text()).not.toMatch(/could not|not loaded/);
});

test("a sign-out on the page of one person changes nothing of the trip of another one who is still signed in", async () => {
  const { count, server, signOut, text, tripIsThere } = await openTwoTabs({ second: BUSHRA });
  server.answers["POST /api/auth/logout"] = () => undefined;
  const asked = count("GET /api/trips/current");
  await signOut(); // on the page of Amina, who does not know of Bushra
  await aMoment();
  tripIsThere();
  expect(text()).toContain("Signed in as Bushra");
  expect(count("GET /api/trips/current")).toBe(asked);
});

test("a sign-out on the page of one person also signs out another one: her trip goes at once, until she signs in", async () => {
  const { server, signedOutText, signOut, text, tripIsThere } = await openTwoTabs({ second: BUSHRA });
  await signOut();
  await signedOutText();
  expect(text()).not.toMatch(/Bushra|Hayatabad|Sana|Arrival at/);
  server.account = BUSHRA;
  await comeBackToTheTab();
  await waitFor(tripIsThere);
});

test.each<[string, (tabs: Tabs) => Promise<void>]>([
  ["knows that her session has ended", ({ sessionEndsByItself }) => sessionEndsByItself()],
  ["has noticed nothing", async () => undefined],
])("someone else signs in and out while nobody looks at a tab that %s: her trip goes there", async (_, before) => {
  const tabs = await openTwoTabs();
  tabs.closeFirst();
  await before(tabs);
  tabs.tripIsThere();
  tabs.server.account = BUSHRA;
  const settings = within(renderApp("/app/settings").container);
  await userEvent.click(await settings.findByRole("button", { name: "Sign out" }));
  await tabs.signedOutText(); // before anybody looks at it
  await waitFor(tabs.nothingOfHersIsHere);
});

test("a stop that waits in the other tab still goes out, and brings nothing back", async () => {
  const { checkIn, count, nothingOfHersIsHere, pressInCheckIn, server, signedOutText, signOut } = await openTwoTabs();
  const answered = gate();
  server.answers["POST /api/trips/checkin"] = () => answered.passed.then(() => TRIPS[ACCOUNT.id]);
  await pressInCheckIn("I'm OK");
  await pressInCheckIn("Stop sharing"); // one goes at once, and one waits behind the check-in
  expect(count("POST /api/trips/stop-sharing")).toBe(1);
  await signOut();
  await signedOutText();
  await answered.open();
  await waitFor(() => expect(count("POST /api/trips/stop-sharing")).toBe(2));
  await aMoment();
  nothingOfHersIsHere();
  // The server has refused the second one, and the page has no place any more to say so.
  const notice = checkIn.getByText(/The account was signed out here, and a button press may not have counted\./);
  expect(notice.textContent).toMatch(
    /A trip link may still work\. To end it, sign in to that account and press “Stop sharing”\.$/,
  );
});

const SIGNED_OUT ="The account was signed out here, and a button press may not have counted.";
const MAY_WORK = " A trip link may still work. To end it, sign in to that account and press “Stop sharing”.";

const UNANSWERED = [
  { button: "Stop sharing", request: "POST /api/trips/stop-sharing", says: SIGNED_OUT + MAY_WORK },
  { button: "I've arrived", request: "POST /api/trips/complete", says: SIGNED_OUT + MAY_WORK },
  { button: "I'm OK", request: "POST /api/trips/checkin", says: SIGNED_OUT },
];

test.each(UNANSWERED)("“$button” gets no answer after a sign-out has emptied its page: a notice says so", async (one) => {
  const { checkIn, nothingOfHersIsHere, pressInCheckIn, server, signedOutText, signOut } = await openTwoTabs();
  const waits = gate();
  server.answers[one.request] = () => waits.passed.then(goesOffline);
  await pressInCheckIn(one.button);
  await signOut();
  await signedOutText();
  await waits.open();
  expect((await checkIn.findByText(/^The account was signed out here/)).textContent).toBe(one.says);
  nothingOfHersIsHere();
});

test.each(UNANSWERED)("“$button” gets no answer, and right after it a sign-out empties the page: a notice says so", async (one) => {
  const { checkIn, nothingOfHersIsHere, pressInCheckIn, server, signedOutText, signOut } = await openTwoTabs();
  server.answers[one.request] = goesOffline;
  await pressInCheckIn(one.button);
  await checkIn.findAllByText(/We could not reach SheRoute/);
  await signOut();
  await signedOutText();
  expect((await checkIn.findByText(/^The account was signed out here/)).textContent).toBe(one.says);
  nothingOfHersIsHere();
});

test("“I've arrived” gets no answer after her trip went and came back with a refused sign-out: a notice says so", async () => {
  const { checkIn, first, pressInCheckIn, server, signOut, tripIsThere } = await openTwoTabs();
  const waits = gate();
  server.answers["POST /api/trips/complete"] = () => waits.passed.then(goesOffline);
  server.answers["POST /api/auth/logout"] = () => failure(429, "rate_limited", "Please wait a little.");
  await pressInCheckIn("I've arrived");
  await signOut();
  await first.findByText(/Please wait a little/);
  await waitFor(tripIsThere);
  await waits.open();
  await checkIn.findByText("We do not know whether your trip has ended, so a link to it may still work.");
});

test("she deletes the account in another tab after “Stop sharing” has failed here: no words about a link", async () => {
  const { checkIn, closeFirst, pressInCheckIn, server } = await openTwoTabs();
  closeFirst();
  const answer = gate();
  server.answers["POST /api/trips/stop-sharing"] = () => answer.passed.then(goesOffline);
  await pressInCheckIn("Stop sharing");
  await userEvent.click(checkIn.getByRole("link", { name: "Nearby Help" }));
  await checkIn.findByRole("heading", { level: 1, name: "Nearby Help" });
  await answer.open();
  await checkIn.findByText(/We do not know whether sharing has stopped/);
  const otherTab = new BroadcastChannel("sheroute.sign-out");
  onTestFinished(() => otherTab.close());
  server.account = null;
  otherTab.postMessage({ accountId: ACCOUNT.id, news: "deleted" });
  await checkIn.findByRole("link", { name: "Sign in" });
  expect(checkIn.queryByRole("button", { name: "Close this message" })).toBeNull();
});

test.each([
  ["signOut", ["asked to sign out", "signed out"]],
  ["deleteAccount", ["asked to delete", "deleted"]],
] as const)("%s: the other tabs hear nothing about her but the id of the account", async (press, news) => {
  const heard: unknown[] = [];
  const channel = new BroadcastChannel("sheroute.sign-out");
  channel.onmessage = ({ data }) => void heard.push(data);
  onTestFinished(() => channel.close());
  const tabs = await openTwoTabs();
  await tabs[press]();
  await tabs.signedOutText();
  expect(heard).toEqual(news.map((one) => ({ accountId: ACCOUNT.id, news: one })));
  expect(Object.keys(localStorage)).toEqual([]);
});

test("a sign-out that the server refuses leaves her signed in, in both tabs", async () => {
  const { checkIn, first, server, signOut, tripIsThere } = await openTwoTabs();
  server.answers["POST /api/auth/logout"] = () => failure(429, "rate_limited", "Please wait a little.");
  await signOut();
  await first.findByText(/Please wait a little/);
  await waitFor(tripIsThere);
  expect(checkIn.getByRole("button", { name: "I'm OK" })).toBeDefined();
});

describe.each([
  [
    "refuses a channel",
    () =>
      vi.stubGlobal(
        "BroadcastChannel",
        class {
          constructor() {
            throw new DOMException("The operation is insecure.", "SecurityError");
          }
        },
      ),
  ],
  [
    "has no channels",
    () => {
      vi.stubGlobal("BroadcastChannel", undefined); // is put back after the test
      Reflect.deleteProperty(globalThis, "BroadcastChannel");
    },
  ],
])("a browser that %s", (_, takeAway) => {
  const emergencyIsThere = () => expect(screen.getAllByRole("button", { name: /Emergency/ })[0]).toBeDefined();

  test("shows the app to a guest", async () => {
    takeAway();
    stubServer(null);
    renderApp("/app/check-in");
    await screen.findByRole("heading", { name: "Safety Check-in" });
    emergencyIsThere();
  });

  test("signs her out in this tab, and the other one does not hear it", async () => {
    takeAway();
    const { first, signOut, tripIsThere } = await openTwoTabs();
    emergencyIsThere();
    await signOut();
    await first.findByRole("heading", { name: "You are signed out on this device" });
    await aMoment();
    tripIsThere();
    emergencyIsThere();
  });
});
