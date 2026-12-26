import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { Account } from "../../hooks/useMe";
import { failure, never, signInRequired, stubServer, stubTimeLimits } from "../../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp } from "../../test-utils";

// She presses a button and opens another page before the answer is there.

const BUSHRA: Account = { ...ACCOUNT, id: "account-2", email: "bushra@example.com", display_name: "Bushra" };
const TRIP = {
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 34.002, lon: 71.54 },
  expected_arrival: new Date(Date.now() + 25 * 60_000).toISOString(),
  status: "active",
  share_enabled: true,
  share_location: false,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: new Date(Date.now() - 5 * 60_000).toISOString(),
  last_checkin_at: null,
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
  await userEvent.click(screen.getByRole("link", { name: page }));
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

  await goTo("Risk Intelligence");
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
  const saddar = { id: "node-9", kind: "suburb", name: "صدر", name_en: "Saddar", name_ur: "صدر", lat: 34.002, lon: 71.54 };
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
