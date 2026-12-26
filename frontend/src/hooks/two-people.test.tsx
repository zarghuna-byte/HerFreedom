import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { failure, never, signInRequired, stubServer, stubTimeLimits } from "../test-server";
import { ACCOUNT, comeBackToTheTab, renderApp, stubGeolocation } from "../test-utils";
import type { Account } from "./useMe";

// Amina has typed or chosen something on a page. It shows where she goes, so the next person at this browser must not
// see it. What she typed as a guest is still there after she signs in.

const BUSHRA: Account = { ...ACCOUNT, id: "account-2", email: "bushra@example.com", display_name: "Bushra" };

const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "Saddar",
  name_en: null,
  name_ur: null,
  lat: 34.002,
  lon: 71.54,
  near_area: null,
  near_place: null,
};

const evidence = { source: "OpenStreetMap", collected_on: "2026-11-30", coverage: null, level: "none", note: "" };
const COMPARISON = {
  options: [
    {
      id: "A",
      matched_preferences: ["balanced"],
      distance_m: 700,
      duration_s: 560,
      indicators: [],
      why: [],
      limitations: [],
      segments: [
        {
          name: "Jamrud Road",
          length_m: 700,
          highway: "residential",
          walkway: "unknown",
          lit: "unknown",
          geometry: [
            { lat: 34.0, lon: 71.5 },
            { lat: 34.0, lon: 71.51 },
          ],
        },
      ],
      facilities: [],
    },
  ],
  recommended_id: "A",
  unavailable_preferences: [],
  disclaimer: "The map data is incomplete.",
};
const CLINIC = {
  id: "node-1",
  type: "clinic",
  name: "Clinic beside her",
  name_en: null,
  name_ur: null,
  lat: 34.0,
  lon: 71.5,
  phone: null,
  opening_hours: null,
  osm_url: "https://www.openstreetmap.org/node/1",
  label: "Clinic beside her",
  distance_m: 40,
  directions_url: "https://www.openstreetmap.org/directions?to=34.0%2C71.5",
  evidence,
};

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

type Tab = ReturnType<typeof within>;

async function search(tab: Tab, name: string, letters = "saddar") {
  const field = await tab.findByRole("combobox", { name });
  await userEvent.type(field, letters);
  await userEvent.click(await tab.findByRole("option", { name: /^Saddar/ }));
}
const press = async (tab: Tab, name: string) => userEvent.click(await tab.findByRole("button", { name }));

/** What she does on each page, and what the page shows of it. */
const PAGES = [
  {
    page: "SafeRoute",
    path: "/app/route",
    async fill(tab: Tab) {
      await search(tab, "Start");
      // Other letters, because the answer for the first field goes at a moment when the second one could be showing it.
      await search(tab, "Destination", "sadd");
      await press(tab, "Compare routes");
      await tab.findByRole("article", { name: "Option A" });
    },
    hers: ["Saddar", "Option A"],
  },
  {
    page: "Nearby Help",
    path: "/app/help",
    async fill(tab: Tab) {
      const browser = stubGeolocation();
      await press(tab, "Use my location");
      act(() => browser.answer({ lat: 34.0, lon: 71.5 }));
      await tab.findByRole("article");
    },
    hers: ["Clinic beside her"],
  },
  {
    page: "Community Reports",
    path: "/app/reports",
    async fill(tab: Tab) {
      await search(tab, "Search for a place in Peshawar");
      await userEvent.type(tab.getByLabelText("What happened (optional)"), "He waits at the gate");
    },
    hers: ["Saddar", "He waits at the gate"],
  },
  {
    page: "Safety Map",
    path: "/app/map",
    async fill(tab: Tab) {
      await search(tab, "Search for a place in Peshawar");
      await tab.findByRole("heading", { name: "Within 1 km of Saddar" });
    },
    hers: ["Saddar"],
  },
  {
    page: "Command Center",
    path: "/app",
    async fill(tab: Tab) {
      await waitFor(() => expect(tab.getByRole("button", { name: "Use the middle of the map" })).toBeDefined());
      await press(tab, "Use the middle of the map");
      await tab.findByRole("heading", { name: "Within 1 km of the middle of the map" });
    },
    hers: ["Within 1 km of the middle of the map"],
  },
  {
    page: "The chat",
    path: "/app/risk",
    async fill(tab: Tab) {
      await press(tab, "Chat with Rumi");
      const box = await tab.findByRole("textbox", { name: "Your question" });
      await userEvent.type(box, "My uncle waits at the gate{Enter}");
      await tab.findByText("Here are the numbers.");
      await userEvent.type(box, "And my");
    },
    hers: ["My uncle waits at the gate", "Here are the numbers.", "And my"],
  },
];

/** What ends a session in Settings, and is told to the other tabs. */
const LEAVE = {
  signOut: (settings: Tab) => press(settings, "Sign out"),
  async deleteAccount(settings: Tab) {
    await press(settings, "Delete my account");
    const dialog = within(screen.getByRole("dialog", { name: /Delete/ }));
    await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
    await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
  },
};

/** Settings in the first tab, and `path` in the second one. `account` is who is signed in in both. */
async function openTabs(path: string, account: Account | null = ACCOUNT) {
  const server = stubServer(account);
  server.answers = {
    "GET /api/places/search?q=saddar": () => [SADDAR],
    "GET /api/places/search?q=sadd": () => [SADDAR],
    "POST /api/routes/compare": () => COMPARISON,
    "POST /api/facilities/nearby": () => [CLINIC],
    "POST /api/chatbot/message": () => ({
      kind: "answer",
      reply: "Here are the numbers.",
      emergency: { text: "Press a number to call.", local: null, contacts: [] },
      suggestions: [],
      links: [],
    }),
    "GET /api/contacts": () => (server.account ? [] : signInRequired()),
    "GET /api/trips/current": () => (server.account ? Response.json(null) : signInRequired()),
    "POST /api/auth/logout": () => void (server.account = null),
    "DELETE /api/account": () => void (server.account = null),
  };
  const first = within(renderApp("/app/settings").container);
  const { container, router } = renderApp(path);
  const second = within(container);
  if (account) await first.findByRole("button", { name: "Sign out" });
  await second.findAllByRole("link", { name: account ? `Signed in as ${account.display_name}` : "Sign in" });
  /** All that can be read there, also in the fields. */
  const seen = () =>
    [container.textContent, ...[...container.querySelectorAll("input, textarea")].map((it) => (it as HTMLInputElement).value)]
      .join("\n")
      .replaceAll(ACCOUNT.display_name, "");
  return {
    server,
    first,
    second,
    router,
    signOut: () => LEAVE.signOut(first),
    deleteAccount: () => LEAVE.deleteAccount(first),
    /** In the browser. The second tab finds out when she comes back to it. */
    async someoneIs(next: Account | null) {
      server.account = next;
      await comeBackToTheTab();
      await second.findAllByRole("link", { name: next ? `Signed in as ${next.display_name}` : "Sign in" });
      await aMoment();
    },
    isThere: (hers: string[]) => hers.forEach((words) => expect(seen()).toContain(words)),
    isGone: (hers: string[]) => hers.forEach((words) => expect(seen()).not.toContain(words)),
  };
}

test.each(PAGES)("$page: she signs out in another tab, and what was hers is gone here", async ({ path, fill, hers }) => {
  const tabs = await openTabs(path);
  await fill(tabs.second);
  tabs.isThere(hers);
  await tabs.signOut();
  await tabs.second.findAllByRole("link", { name: "Sign in" });
  await waitFor(() => tabs.isGone(hers));
  await tabs.someoneIs(BUSHRA);
  tabs.isGone(hers);
});

test.each(PAGES)("$page: it stays when her session ends by itself, and goes when someone else signs in", async (one) => {
  const tabs = await openTabs(one.path);
  await one.fill(tabs.second);
  await tabs.someoneIs(null);
  tabs.isThere(one.hers);
  await tabs.someoneIs(ACCOUNT);
  tabs.isThere(one.hers);
  await tabs.someoneIs(null);
  await tabs.someoneIs(BUSHRA);
  tabs.isGone(one.hers);
});

test.each(PAGES)("$page: a guest who signs in in another tab keeps everything", async ({ path, fill, hers }) => {
  const tabs = await openTabs(path, null);
  await fill(tabs.second);
  await tabs.someoneIs(ACCOUNT);
  tabs.isThere(hers);
});

test("someone else signs in without a sign-out before, and the first person's route is gone", async () => {
  const { path, fill, hers } = PAGES[0]!;
  const tabs = await openTabs(path);
  await fill(tabs.second);
  await tabs.someoneIs(BUSHRA);
  tabs.isGone(hers);
});

test.each(PAGES)("$page: she deletes the account in another tab, and what was hers is gone here", async ({ path, fill, hers }) => {
  const tabs = await openTabs(path);
  await fill(tabs.second);
  tabs.isThere(hers);
  await tabs.deleteAccount();
  await tabs.second.findAllByRole("link", { name: "Sign in" });
  await waitFor(() => tabs.isGone(hers));
  expect(tabs.second.queryByRole("button", { name: "Close this message" })).toBeNull();
});

test("deleting the account takes her route away in the other tab, and a wrong password does not", async () => {
  const { path, fill, hers } = PAGES[0]!;
  const tabs = await openTabs(path);
  await fill(tabs.second);
  const { answers } = tabs.server;
  const deletes = answers["DELETE /api/account"]!;
  answers["DELETE /api/account"] = () => failure(400, "invalid_input", "The password is not right.");
  await tabs.deleteAccount();
  await screen.findByText(/The password is not right/);
  await aMoment();
  tabs.isThere(hers);
  answers["DELETE /api/account"] = deletes;
  const dialog = within(screen.getByRole("dialog", { name: /Delete/ }));
  await userEvent.type(dialog.getByLabelText("Password"), "made-up password");
  await userEvent.click(dialog.getByRole("button", { name: "Delete account" }));
  await tabs.second.findAllByRole("link", { name: "Sign in" });
  await waitFor(() => tabs.isGone(hers));
});

test("a sign-out without a reply: her route is gone, and what the next guest chose stays when she signs in", async () => {
  const { path, fill, hers } = PAGES[0]!;
  const tabs = await openTabs(path);
  await fill(tabs.second);
  tabs.server.answers["POST /api/auth/logout"] = () => {
    tabs.server.account = null;
    throw new TypeError("Failed to fetch");
  };
  await tabs.signOut();
  await tabs.second.findAllByRole("link", { name: "Sign in" });
  await waitFor(() => tabs.isGone(hers));
  await fill(tabs.second); // Bushra, who has not signed in yet
  await tabs.someoneIs(BUSHRA);
  tabs.isThere(hers);
});

test.each([
  ["signs out", "signOut"],
  ["deletes the account", "deleteAccount"],
] as const)("someone else signs in and %s in another tab, before this one has noticed: her route is gone here", async (_, leave) => {
  const { path, fill, hers } = PAGES[0]!;
  const tabs = await openTabs(path);
  await fill(tabs.second);
  tabs.server.account = BUSHRA; // Amina's session has ended by itself, and nobody looks at her tab
  await LEAVE[leave](within(renderApp("/app/settings").container));
  await waitFor(() => tabs.isGone(hers));
});

test("the sign-out of the person before comes very late: the check-in form keeps what the next one types", async () => {
  const { second } = await openTabs("/app/check-in", BUSHRA);
  const time = async () => (await second.findByLabelText(/When do you expect to arrive/)) as HTMLInputElement;
  await userEvent.type(await time(), "18:30");
  const otherTab = new BroadcastChannel("sheroute.sign-out");
  onTestFinished(() => otherTab.close());
  otherTab.postMessage({ accountId: ACCOUNT.id, news: "signed out" });
  await aMoment();
  expect((await time()).value).toBe("18:30");
  await userEvent.clear(await time());
  await userEvent.type(await time(), "19:45");
  expect((await time()).value).toBe("19:45");
});

test("a sign-out gets no answer and she is still signed in: what she typed in the other tab after it stays", async () => {
  const limits = stubTimeLimits();
  const { path, fill, hers } = PAGES.find(({ page }) => page === "Community Reports")!;
  const tabs = await openTabs(path);
  tabs.server.answers["POST /api/auth/logout"] = never;
  await tabs.signOut();
  await aMoment();
  await fill(tabs.second);
  act(() => limits.runOutAfter(15_000));
  await tabs.first.findByText(/You may still be signed in/);
  await aMoment();
  tabs.isThere(hers);
});

test.each([
  ["signs out", "signOut"],
  ["deletes the account", "deleteAccount"],
] as const)("a guest signs in and %s in the other tab, before this one has noticed: her route is gone here", async (_, leave) => {
  const { path, fill, hers } = PAGES[0]!;
  const tabs = await openTabs(path, null);
  await fill(tabs.second);
  tabs.server.answers["POST /api/auth/login"] = () => (tabs.server.account = ACCOUNT);
  await userEvent.click(within(tabs.first.getByRole("main")).getByRole("link", { name: "Sign in" }));
  await userEvent.type(await tabs.first.findByLabelText("Email address"), ACCOUNT.email);
  await userEvent.type(tabs.first.getByLabelText("Password"), "made-up password");
  await press(tabs.first, "Sign in");
  await tabs[leave]();
  await waitFor(() => tabs.isGone(hers));
});

// The destination that a page hands over to the check-in

async function bringSaddar(tabs: Awaited<ReturnType<typeof openTabs>>) {
  await PAGES[0]!.fill(tabs.second);
  await press(tabs.second, "Start a check-in for this trip");
}
const destination = async (tab: Tab) =>
  (await tab.findByRole("combobox", { name: "Where are you going?" })) as HTMLInputElement;

test("a guest compares routes, starts a check-in and signs in from there: her destination is filled in", async () => {
  const tabs = await openTabs("/app/route", null);
  await bringSaddar(tabs);
  await tabs.second.findByText(/is filled in after you sign in here/);
  tabs.server.answers["POST /api/auth/login"] = () => (tabs.server.account = ACCOUNT);
  await userEvent.click(within(tabs.second.getByRole("main")).getByRole("link", { name: "Sign in" }));
  await userEvent.type(await tabs.second.findByLabelText("Email address"), ACCOUNT.email);
  await userEvent.type(tabs.second.getByLabelText("Password"), "made-up password");
  await press(tabs.second, "Sign in");
  expect((await destination(tabs.second)).value).toBe("Saddar");
});

test("the same guest signs in in the other tab: her destination is filled in", async () => {
  const tabs = await openTabs("/app/route", null);
  await bringSaddar(tabs);
  await tabs.second.findByText(/is filled in after you sign in here/);
  await tabs.someoneIs(ACCOUNT);
  expect((await destination(tabs.second)).value).toBe("Saddar");
});

test("her session ends by itself, she brings a destination, and someone else signs in: the form is empty", async () => {
  const tabs = await openTabs("/app/route");
  await tabs.someoneIs(null);
  await bringSaddar(tabs);
  await tabs.second.findByText(/is filled in after you sign in here/);
  await tabs.someoneIs(BUSHRA);
  expect((await destination(tabs.second)).value).toBe("");
});
