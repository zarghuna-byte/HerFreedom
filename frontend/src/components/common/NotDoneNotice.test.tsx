import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { Account } from "../../hooks/useMe";
import { failure, never, signInRequired, stubServer, stubTimeLimits } from "../../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp, stubGeolocation } from "../../test-utils";

// She presses a button and opens another page before the answer is there.

const BUSHRA: Account = { ...ACCOUNT, id: "account-2", email: "bushra@example.com", display_name: "Bushra" };
const TRIP = {
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 53.802, lon: -1.51 },
  expected_arrival: new Date(Date.now() + 25 * 60_000).toISOString(),
  status: "active",
  share_enabled: true,
  share_location: false,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: new Date(Date.now() - 5 * 60_000).toISOString(),
  last_checkin_at: null as string | null,
  last_location: null,
};
const UNSHARED = { ...TRIP, share_enabled: false };

beforeEach(() => localStorage.clear());

type Reply = () => unknown;
const noNetwork: Reply = () => {
  throw new TypeError("Failed to fetch");
};
const refuses: Reply = () => failure(429, "rate_limited", "Please wait a little.");

const main = () => within(screen.getByRole("main"));
const notice = () => screen.queryByRole("button", { name: "Close this message" })?.parentElement ?? null;
const words = () => notice()?.querySelector("[role=alert]")?.textContent;
const close = () => userEvent.click(screen.getByRole("button", { name: "Close this message" }));
const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
async function goTo(page: string) {
  await userEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: page }));
  await screen.findByRole("heading", { level: 1, name: page });
}

async function openApp(path = "/app/check-in", trip: typeof TRIP | null = TRIP) {
  const state = { trip };
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => [],
    "GET /api/trips/current": () => (server.account ? Response.json(state.trip) : signInRequired()),
  });
  renderApp(path);
  await screen.findByRole("link", { name: "Signed in as Amina" });
  return {
    server,
    state,
    press: async (name: string) => userEvent.click(await main().findByRole("button", { name })),
    /** The answer to `request` waits until the test gives it. */
    hold(request: string) {
      let give!: (reply: Reply) => void;
      const reply = new Promise<Reply>((resolve) => (give = resolve));
      server.answers[request] = async () => (await reply)();
      return (answer: Reply) => act(async () => give(answer));
    },
  };
}

const PRESSES = [
  {
    button: "Stop sharing",
    request: "POST /api/trips/stop-sharing",
    refused: "Sharing was not stopped, so the link may still work.",
    unclear: "We do not know whether sharing has stopped, so the link may still work.",
  },
  {
    button: "I've arrived",
    request: "POST /api/trips/complete",
    refused: "Your trip did not end, so a link to it may still work.",
    unclear: "We do not know whether your trip has ended, so a link to it may still work.",
    unclearHere: "We do not know whether your trip ended.",
  },
  {
    button: "Make a new link",
    request: "POST /api/trips/stop-sharing", // that comes first
    refused: "There is no new link, and an old one may still work.",
    unclear: "We do not know whether there is a new link, and an old one may still work.",
    unclearHere: "We do not know whether the old link still works, so we did not make a new one.",
  },
  {
    button: "I'm OK",
    request: "POST /api/trips/checkin",
    refused: "Your check-in was not saved.",
    unclear: "We do not know whether your check-in was saved.",
  },
  {
    button: "Add 15 minutes",
    request: "POST /api/trips/checkin",
    refused: "Your arrival time was not changed.",
    unclear: "We do not know whether your arrival time was changed.",
  },
];

test.each(PRESSES)("“$button” fails after she has left the page: every page says so", async (one) => {
  const { hold, press } = await openApp();
  const answer = hold(one.request);
  await press(one.button);
  await goTo("Nearby Help");
  expect(notice()).toBeNull();
  await answer(noNetwork);
  await waitFor(() => expect(words()).toBe(`${one.unclear} Open Check-in to look.`));

  await goTo("Insights");
  expect(words()).toContain(one.unclear);
  await userEvent.click(within(notice()!).getByRole("link", { name: "Open Check-in" }));
  await screen.findByRole("heading", { name: "Your trip to Saddar" });
  expect(words()).toBe(one.unclear); // she is there now
  expect(within(notice()!).queryByRole("link")).toBeNull();
  await close();
  expect(notice()).toBeNull();
});

test.each(PRESSES)("“$button” is refused after she has left the page: it says that it was not done", async (one) => {
  const { hold, press } = await openApp();
  const answer = hold(one.request);
  await press(one.button);
  await goTo("Nearby Help");
  await answer(refuses);
  await waitFor(() => expect(words()).toBe(`${one.refused} Open Check-in to try again.`));
});

test.each(PRESSES)("“$button” fails while its page is open: only the page says so", async (one) => {
  const { hold, press } = await openApp();
  const answer = hold(one.request);
  await press(one.button);
  await answer(refuses);
  await main().findByText(/Please wait a little/);
  await aMoment();
  expect(notice()).toBeNull();

  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + 5_000); // time to read it
  await goTo("Nearby Help");
  await aMoment();
  expect(notice()).toBeNull();
});

/** The connection is there, and nothing comes back. The server may have done it all the same. */
async function pressWithoutAnswer({ button, request }: (typeof PRESSES)[number]) {
  const limits = stubTimeLimits();
  const { press, server } = await openApp();
  server.answers[request] = never;
  await press(button);
  return () => act(async () => limits.runOutAfter(15_000));
}

test.each(PRESSES)("“$button” has no answer after 15 seconds: the page says that nobody knows", async (one) => {
  const waitTooLong = await pressWithoutAnswer(one);
  expect(screen.queryByText(/We do not know whether/)).toBeNull();
  await waitTooLong();
  const says = await main().findByText(/We do not know whether/);
  expect(says.closest("[role=alert]")!.textContent).toContain(one.unclearHere ?? one.unclear);
  expect(notice()).toBeNull();
});

test.each(PRESSES)("“$button” has no answer after 15 seconds, and she has left: every page says that nobody knows", async (one) => {
  const waitTooLong = await pressWithoutAnswer(one);
  await goTo("Nearby Help");
  expect(notice()).toBeNull();
  await waitTooLong();
  await waitFor(() => expect(words()).toBe(`${one.unclear} Open Check-in to look.`));
});

test("a failure in the moment before the next page is there is told on that page", async () => {
  const { hold, press } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await answer(noNetwork); // on a slow network, the next page can take seconds after her click
  expect(notice()).toBeNull();
  await goTo("Nearby Help");
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
});

test("a failure that the same button has made good, or the end of the trip, is not told when she leaves", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  await answer(refuses);
  await main().findByText(/Please wait a little/);
  await press("Add 15 minutes");
  await main().findAllByText(/Please wait a little/);
  server.answers["POST /api/trips/checkin"] = () => TRIP;
  await press("I'm OK");
  await main().findByText(/Your check-in is saved\./);
  server.answers["POST /api/trips/complete"] = () => {
    state.trip = null;
    return { ...TRIP, status: "completed" };
  };
  await press("I've arrived");
  await main().findByRole("heading", { name: "Start a trip" });
  await aMoment();
  expect(notice()).toBeNull();
  await goTo("Nearby Help");
  await aMoment();
  expect(notice()).toBeNull();
});

test("nothing is said when it works after she has left the page", async () => {
  const { hold, press, state } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goTo("Nearby Help");
  await answer(() => (state.trip = UNSHARED));
  await aMoment();
  expect(notice()).toBeNull();
});

async function fillInAndStart(press: (name: string) => Promise<void>) {
  await main().findByRole("heading", { name: "Start a trip" });
  await userEvent.type(main().getByRole("combobox", { name: "Where are you going?" }), "sadd");
  await userEvent.click(await main().findByRole("option", { name: /Saddar/ }));
  fireEvent.change(main().getByLabelText(/When do you expect to arrive/), { target: { value: "23:59" } });
  await press("Start trip");
}

test.each([
  ["is refused", refuses, "Your trip did not start. Open Check-in to try again."],
  ["gets no answer", noNetwork, "We do not know whether your trip started. Open Check-in to look."],
])("“Start trip” %s after she has left the page: every page says so", async (_, reply, text) => {
  const { hold, press, server, state } = await openApp("/app/check-in", null);
  const saddar = { id: "node-9", kind: "suburb", name: "صدر", name_en: "Saddar", name_ur: "صدر", lat: 53.802, lon: -1.51 };
  server.answers["GET /api/places/search?q=sadd"] = () => [{ ...saddar, near_area: "Cantonment", near_place: null }];
  const answer = hold("POST /api/trips/start");
  await fillInAndStart(press);
  await goTo("Nearby Help");
  await answer(reply);
  await waitFor(() => expect(words()).toBe(text));

  state.trip = TRIP; // the request had arrived after all, or she has started it on another device
  await goTo("Safety Check-in");
  await screen.findByRole("heading", { name: "Your trip to Saddar" });
  if (reply === noNetwork) expect(notice()).toBeNull();
  else expect(words()).toBe("Your trip did not start."); // this can be another trip
});

const WITH_POSITION = { ...TRIP, share_location: true };
const NO_POSITION = "Your position was not added to the link.";

async function openAppWithPosition() {
  const phone = stubGeolocation();
  const app = await openApp("/app/check-in", WITH_POSITION);
  app.server.answers["POST /api/trips/checkin"] = () => WITH_POSITION;
  const sent = () => app.server.sent.filter(({ request }) => request === "POST /api/trips/checkin").length;
  return { ...app, phone, sent };
}

test.each([
  ["while the phone looks for her position", async () => void (await main().findByText(/Adding your position to the link/))],
  ["before her check-in is saved", async () => {}],
])("she leaves %s: every page says that it is not on the link", async (when, wait) => {
  const { hold, phone, press, sent } = await openAppWithPosition();
  const answer = when.startsWith("before") ? hold("POST /api/trips/checkin") : async () => {};
  await press("I'm OK");
  await wait();
  await goTo("Nearby Help");
  await waitFor(() => expect(words()).toBe(`${NO_POSITION} Open Check-in to try again.`));
  await answer(() => WITH_POSITION);
  await act(async () => phone.answer({ lat: 53.8, lon: -1.55 }));
  await aMoment();
  expect(sent()).toBe(1); // without the position
  expect(words()).toContain(NO_POSITION);

  await goTo("Safety Check-in");
  await press("I'm OK");
  await act(async () => phone.answer({ lat: 53.8, lon: -1.55 }));
  await main().findByText(/your position is on the link/);
  expect(notice()).toBeNull();
});

test.each(["Stop sharing", "Make a new link"])("she leaves after “%s”: nothing about a position", async (button) => {
  const { hold, press } = await openAppWithPosition();
  await press("I'm OK");
  await main().findByText(/Adding your position to the link/);
  const answer = hold("POST /api/trips/stop-sharing");
  await press(button);
  await goTo("Nearby Help");
  await aMoment();
  expect(notice()).toBeNull();
  await answer(refuses); // or it fails after its 15 seconds, in the app of a later test
});

test.each([
  ["just before she leaves: the next page says it too", 0, NO_POSITION],
  ["and she has had time to read it: nothing more is said", 5_000, undefined],
])("the phone does not give her position, %s", async (_, later, says) => {
  const { phone, press } = await openAppWithPosition();
  await press("I'm OK");
  await act(async () => phone.fail(1));
  await main().findByText(new RegExp(NO_POSITION));
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + later);
  await goTo("Nearby Help");
  await aMoment();
  if (says) expect(words()).toContain(says);
  else expect(notice()).toBeNull();
});

test("in development, where effects run twice, only a position that she wanted is told", async () => {
  configure({ reactStrictMode: true });
  onTestFinished(() => configure({ reactStrictMode: false }));
  const { press } = await openAppWithPosition();
  await goTo("Nearby Help");
  await aMoment();
  expect(notice()).toBeNull();
  await goTo("Safety Check-in");
  await press("I'm OK");
  await main().findByText(/Adding your position to the link/);
  expect(notice()).toBeNull();
  await goTo("Nearby Help");
  await waitFor(() => expect(words()).toContain(NO_POSITION));
});

test("the notice goes when “Stop sharing” works", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(notice()).not.toBeNull());
  await goTo("Safety Check-in");
  await main().findByRole("heading", { name: "Your trip to Saddar" });
  expect(notice()).not.toBeNull();
  server.answers["POST /api/trips/stop-sharing"] = () => (state.trip = UNSHARED);
  await press("Stop sharing");
  await main().findByText("The link no longer works.");
  expect(notice()).toBeNull();
});

test("the notice goes when “I'm OK” works", async () => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  await goTo("Nearby Help");
  await answer(refuses);
  await waitFor(() => expect(notice()).not.toBeNull());
  await goTo("Safety Check-in");
  await press("I'm OK"); // it is refused again, and the page says that
  await main().findByText(/Please wait a little/);
  expect(notice()).not.toBeNull();
  server.answers["POST /api/trips/checkin"] = () => TRIP;
  await press("I'm OK");
  await main().findByText(/Your check-in is saved\./);
  expect(notice()).toBeNull();
});

test.each([
  ["the trip has no link any more", UNSHARED],
  ["the trip has ended", null],
])("“Stop sharing” gets no answer, but %s: nothing is left to say", async (_, now) => {
  const { hold, press, state } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goTo("Nearby Help");
  state.trip = now;
  await answer(noNetwork); // the page that is gone asks for the trip once more
  await aMoment();
  expect(notice()).toBeNull();
});

const TRIP_2 = { ...TRIP, id: "trip-2", destination_name: "Hayatabad" };

test.each(PRESSES)("“$button” fails, and another trip is open now: nothing is said about the trip before", async (one) => {
  const { hold, press, state } = await openApp();
  const answer = hold(one.request);
  await press(one.button);
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(notice()).not.toBeNull());
  state.trip = TRIP_2; // from another tab, where she has ended the first one
  await goTo("Safety Check-in");
  await main().findByRole("heading", { name: "Your trip to Hayatabad" });
  expect(notice()).toBeNull();
});

test("“Stop sharing” finds the session ended, and another trip is open when she is back: nothing is said", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  server.account = null;
  await answer(signInRequired);
  await waitFor(() => expect(words()).toMatch(/A trip link may still work/));
  server.account = ACCOUNT;
  state.trip = TRIP_2;
  await comeBackToTheTab();
  await main().findByRole("heading", { name: "Your trip to Hayatabad" });
  expect(notice()).toBeNull();
});

/** Every reply of the server has its time, which is ahead of this device by `ahead`. */
function serverClock(ahead: number) {
  const answer = window.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const reply = await answer(url, init);
    reply.headers.set("Cache-Control", "no-store");
    reply.headers.set("Date", new Date(Date.now() + ahead).toUTCString());
    return reply;
  });
  return (since = 0) => new Date(Date.now() + ahead + since).toISOString();
}

const HOUR = 60 * 60_000;
test.each([
  ["the clock of the phone is right", 0],
  ["the clock of the phone is an hour late", HOUR],
  ["the clock of the phone is an hour early", -HOUR],
])("“I'm OK” gets no answer, and Check-in shows whether it was saved: %s", async (_, ahead) => {
  const { hold, press, state } = await openApp();
  const serverTime = serverClock(ahead);
  await goTo("Nearby Help"); // these replies have the time of the server
  await goTo("Safety Check-in");
  state.trip = { ...TRIP, last_checkin_at: serverTime(-10 * 60_000) };
  await comeBackToTheTab();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(words()).toMatch(/whether your check-in was saved/));
  await aMoment();
  expect(notice()).not.toBeNull(); // the last one is from before the press

  state.trip = { ...TRIP, last_checkin_at: serverTime(1_000) }; // it was saved after all
  await goTo("Safety Check-in");
  await main().findByText(/Last check-in at/);
  await waitFor(() => expect(notice()).toBeNull());
});

test("“I'm OK” is refused, and there is a later check-in from another tab: this one was not saved", async () => {
  const { hold, press, state } = await openApp();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  await goTo("Nearby Help");
  state.trip = { ...TRIP, last_checkin_at: new Date(Date.now() + 1_000).toISOString() };
  await answer(refuses);
  await waitFor(() => expect(words()).toMatch(/^Your check-in was not saved\./));
  await aMoment();
  expect(notice()).not.toBeNull();
});

test("“Stop sharing” comes before all other presses, and closing it leaves the next one", async () => {
  const { hold, press } = await openApp();
  const saved = hold("POST /api/trips/checkin");
  await press("I'm OK");
  const stopped = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await press("I've arrived");
  await goTo("Nearby Help");
  await saved(noNetwork);
  await waitFor(() => expect(words()).toMatch(/check-in was saved/));
  await stopped(noNetwork); // and there is no network for the last one
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
  await aMoment();
  expect(words()).toMatch(/whether sharing has stopped/);
  await close();
  expect(words()).toMatch(/whether your trip has ended/);
  await close();
  expect(words()).toMatch(/check-in was saved/);
  await close();
  expect(notice()).toBeNull();
});

test("“Sign out” fails after she has left Settings: every page says so", async () => {
  const { hold, press, server } = await openApp("/app/settings");
  const answer = hold("POST /api/auth/logout");
  await press("Sign out");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(words()).toBe("You may still be signed in here. Open Settings to look."));
  await userEvent.click(within(notice()!).getByRole("link", { name: "Open Settings" }));
  await screen.findByRole("heading", { level: 1, name: /^Settings/ });
  server.answers["POST /api/auth/logout"] = () => void (server.account = null);
  await press("Sign out");
  await screen.findByText("You are signed out on this device");
  expect(notice()).toBeNull();
});

test("“Sign out” is refused after she has left Settings: she is still signed in", async () => {
  const { hold, press } = await openApp("/app/settings");
  const answer = hold("POST /api/auth/logout");
  await press("Sign out");
  await goTo("Nearby Help");
  await answer(refuses);
  await waitFor(() => expect(words()).toBe("You are still signed in here. Open Settings to try again."));
});

test("“Sign out” has worked, only the answer got lost: nothing is left to say", async () => {
  const { hold, press, server } = await openApp("/app/settings");
  const answer = hold("POST /api/auth/logout");
  await press("Sign out");
  await goTo("Nearby Help");
  server.account = null;
  await answer(noNetwork);
  await screen.findByRole("link", { name: "Sign in" });
  expect(notice()).toBeNull();
});

test("after a sign-out, the notice names nobody and still says that a link may work", async () => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(notice()).not.toBeNull());
  server.account = null;
  await comeBackToTheTab();
  await waitFor(() => expect(words()).toMatch(/^The account was signed out here, /));
  expect(words()).toMatch(
    /a button press may not have counted\. A trip link may still work\. To end it, sign in to that account and press “Stop sharing”\.$/,
  );

  server.account = ACCOUNT; // she signs in again
  await comeBackToTheTab();
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
});

const SIGNED_OUT = "The account was signed out here, and a button press may not have counted.";
const ABOUT_A_LINK = " A trip link may still work. To end it, sign in to that account and press “Stop sharing”.";

test.each([
  ["Stop sharing", "POST /api/trips/stop-sharing", SIGNED_OUT + ABOUT_A_LINK],
  ["I've arrived", "POST /api/trips/complete", SIGNED_OUT + ABOUT_A_LINK],
  ["I'm OK", "POST /api/trips/checkin", SIGNED_OUT],
])("“%s” finds the session ended after she has left: only the end of a link gives words about a link", async (button, request, says) => {
  const { hold, press, server } = await openApp();
  const answer = hold(request);
  await press(button);
  await goTo("Nearby Help");
  server.account = null;
  await answer(signInRequired);
  await waitFor(() => expect(words()).toBe(says));
});

test.each([
  ["is refused", refuses, "Your trip did not end. Open Check-in to try again."],
  ["gets no answer", noNetwork, "We do not know whether your trip has ended. Open Check-in to look."],
])("“I've arrived” %s for a trip that has no link: nothing about a link", async (_, reply, says) => {
  const { hold, press } = await openApp("/app/check-in", UNSHARED);
  const answer = hold("POST /api/trips/complete");
  await press("I've arrived");
  await goTo("Nearby Help");
  await answer(reply);
  await waitFor(() => expect(words()).toBe(says));
});

test("“I've arrived” is refused, then “Stop sharing” works: the words about the link go, the others stay", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/complete");
  await press("I've arrived");
  await goTo("Nearby Help");
  await answer(refuses);
  await waitFor(() => expect(words()).toMatch(/^Your trip did not end, so a link to it may still work\./));
  await goTo("Safety Check-in");
  server.answers["POST /api/trips/stop-sharing"] = () => (state.trip = UNSHARED);
  await press("Stop sharing");
  await main().findByText("The link no longer works.");
  expect(words()).toBe("Your trip did not end.");
});

test("a new link fails for a trip that has none: nothing about an old one", async () => {
  const { hold, press, server } = await openApp("/app/check-in", UNSHARED);
  await main().findByRole("heading", { name: "Your trip to Saddar" });
  server.answers["GET /api/trips/current"] = noNetwork; // or the newest trip would show that there is no link
  const answer = hold("POST /api/trips/share");
  await press("Make a link");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(words()).toBe("We do not know whether there is a new link. Open Check-in to look."));
});

test.each([
  ["has a link", TRIP, SIGNED_OUT + ABOUT_A_LINK],
  ["has no link", UNSHARED, SIGNED_OUT],
  ["is not there", null, SIGNED_OUT],
])("the session has ended when she deletes the account, and her trip %s", async (_, trip, says) => {
  const { hold, server } = await openApp("/app/check-in", trip);
  await main().findByRole("heading", { name: trip ? "Your trip to Saddar" : "Start a trip" });
  await goToSettings();
  const answer = hold("DELETE /api/account");
  await deleteAccount();
  server.account = null;
  await answer(signInRequired);
  await waitFor(() => expect(words()).toBe(says));
});

test("“I'm OK” finds the session ended while its page is open: no notice, the page says it", async () => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  server.account = null;
  await answer(signInRequired);
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await aMoment();
  expect(notice()).toBeNull();
});

async function goToSettings() {
  await userEvent.click(screen.getByRole("link", { name: "Signed in as Amina" }));
  await screen.findByRole("heading", { level: 1, name: /^Settings/ });
}

async function deleteAccount() {
  await userEvent.click(await main().findByRole("button", { name: "Delete my account" }));
  const dialog = within(screen.getByRole("dialog"));
  await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
  await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
}

test("she deletes the account after “Stop sharing” has failed: no notice says that a link may work", async () => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goToSettings();
  await answer(noNetwork);
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
  server.answers["DELETE /api/account"] = () => void (server.account = null);
  await deleteAccount();
  await main().findByText(/Trip links do not work any more/);
  expect(notice()).toBeNull();
  await goTo("Nearby Help");
  expect(notice()).toBeNull();
});

test.each([
  ["nobody is signed in", signInRequired],
  ["there is no network", noNetwork],
  ["somebody else is signed in", () => failure(409, "account_changed", "Another account is signed in on this device now.")],
])("“Stop sharing” fails after she has deleted the account, because %s: nothing is said", async (_, reply) => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goToSettings();
  server.answers["DELETE /api/account"] = () => void (server.account = null);
  await deleteAccount();
  await main().findByText(/Trip links do not work any more/);
  await answer(reply);
  await aMoment();
  expect(notice()).toBeNull();
});

const MAY_BE_DELETED = "Your account may already be deleted. If you can still sign in, it is not deleted.";

/** The server has deleted the account, and its reply gets lost. */
async function deleteWithoutReply({ hold, server }: Awaited<ReturnType<typeof openApp>>) {
  const answer = hold("DELETE /api/account");
  await deleteAccount();
  server.account = null;
  await answer(noNetwork);
  await main().findByRole("heading", { name: "You are signed out on this device" });
}

test("the account is deleted and the reply gets lost: the page that comes says it, once", async () => {
  const app = await openApp();
  await main().findByRole("heading", { name: "Your trip to Saddar" });
  await goToSettings();
  await deleteWithoutReply(app);
  await waitFor(() => expect(words()).toBe(MAY_BE_DELETED)); // and nothing about her link
  expect(screen.getAllByText(MAY_BE_DELETED)).toHaveLength(1);
  await close();
  await goTo("Nearby Help");
  await aMoment();
  expect(notice()).toBeNull();
});

test.each([
  ["she can sign in, so the account is not deleted", ACCOUNT],
  ["somebody else signs in", BUSHRA],
])("the reply to a deletion gets lost, then %s: the words go for good", async (_, next) => {
  const app = await openApp("/app/settings", null);
  await deleteWithoutReply(app);
  await waitFor(() => expect(words()).toBe(MAY_BE_DELETED));
  app.server.account = next;
  await comeBackToTheTab();
  await screen.findByRole("link", { name: `Signed in as ${next.display_name}` });
  await aMoment();
  expect(notice()).toBeNull();
  app.server.account = null;
  await comeBackToTheTab();
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await aMoment();
  expect(notice()).toBeNull();
});

test("no reply to a deletion, and at the next press nobody is signed in: the first one may have worked", async () => {
  const { hold, server } = await openApp("/app/settings");
  const answer = hold("DELETE /api/account");
  await deleteAccount();
  server.offline = true; // so the page cannot find out yet
  await answer(noNetwork);
  const dialog = within(screen.getByRole("dialog"));
  await dialog.findByText(new RegExp(MAY_BE_DELETED));
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + 5_000); // she has read it
  server.offline = false;
  server.account = null;
  server.answers["DELETE /api/account"] = signInRequired;
  await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
  await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
  await main().findByRole("heading", { name: "You are signed out on this device" });
  await waitFor(() => expect(words()).toBe(MAY_BE_DELETED));
});

test("a deletion is lost on the way and she is still signed in: only the dialog says it", async () => {
  const { server } = await openApp("/app/settings");
  server.answers["DELETE /api/account"] = noNetwork;
  await deleteAccount();
  await screen.findByText(new RegExp(MAY_BE_DELETED));
  await aMoment();
  await userEvent.click(screen.getByRole("button", { name: "Keep my account" }));
  await aMoment();
  expect(notice()).toBeNull();
});

test("the first deletion is lost on the way and the second one works: no words about the first one", async () => {
  const { server } = await openApp("/app/settings");
  server.answers["DELETE /api/account"] = noNetwork;
  await deleteAccount();
  const dialog = within(screen.getByRole("dialog"));
  await dialog.findByText(new RegExp(MAY_BE_DELETED));
  server.answers["DELETE /api/account"] = () => void (server.account = null);
  await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
  await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
  await main().findByText(/Trip links do not work any more/);
  await aMoment();
  expect(notice()).toBeNull();
});

test("“Stop sharing” has failed, then the reply to a deletion gets lost: both are said, as long as nobody knows", async () => {
  const app = await openApp();
  const answer = app.hold("POST /api/trips/stop-sharing");
  await app.press("Stop sharing");
  await goToSettings();
  await answer(noNetwork);
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
  await deleteWithoutReply(app);
  await waitFor(() => expect(words()).toBe(MAY_BE_DELETED + ABOUT_A_LINK));
  app.server.account = ACCOUNT; // she can sign in
  await comeBackToTheTab();
  await waitFor(() => expect(words()).toMatch(/whether sharing has stopped/));
});

test("a deletion that is refused takes no words away", async () => {
  const { hold, press, server } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goToSettings();
  await answer(noNetwork);
  await waitFor(() => expect(notice()).not.toBeNull());
  server.answers["DELETE /api/account"] = () => failure(403, "not_allowed", "That password is not right.");
  await deleteAccount();
  await screen.findByText("That password is not right.");
  expect(words()).toMatch(/whether sharing has stopped/);
});

test("she deletes the account after another one was signed in for a while: the words about her link go", async () => {
  const { press, server } = await openApp();
  await main().findByRole("heading", { name: "Your trip to Saddar" });
  server.account = BUSHRA;
  await press("Stop sharing"); // the server refuses it, because it is for Amina
  await waitFor(() => expect(words()).toMatch(/A trip link of that account may still work/));
  server.account = ACCOUNT;
  await comeBackToTheTab();
  await screen.findByRole("link", { name: "Signed in as Amina" });
  await goToSettings();
  expect(words()).toMatch(/A trip link of that account may still work/);
  server.answers["DELETE /api/account"] = () => void (server.account = null);
  await deleteAccount();
  await main().findByText(/Trip links do not work any more/);
  expect(notice()).toBeNull();
});

test("on the page of the next person, nothing is said about a press of the person before", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/stop-sharing");
  await press("Stop sharing");
  await goTo("Nearby Help");
  await answer(noNetwork);
  await waitFor(() => expect(notice()).not.toBeNull());
  server.account = BUSHRA;
  state.trip = null;
  await comeBackToTheTab();
  await screen.findByRole("link", { name: "Signed in as Bushra" });
  expect(notice()).toBeNull();

  server.account = null; // nor later, when nobody is signed in
  await comeBackToTheTab();
  await screen.findByRole("link", { name: "Sign in" });
  expect(notice()).toBeNull();
});

test("a press that fails when the next person is already there says nothing on her page", async () => {
  const { hold, press, server, state } = await openApp();
  const answer = hold("POST /api/trips/checkin");
  await press("I'm OK");
  await goTo("Nearby Help");
  server.account = BUSHRA;
  state.trip = null;
  await comeBackToTheTab();
  await screen.findByRole("link", { name: "Signed in as Bushra" });
  await answer(noNetwork);
  await aMoment();
  expect(notice()).toBeNull();
});
