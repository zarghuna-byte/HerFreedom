import { focusManager, QueryCache } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import contacts from "../../content/emergency-contacts.json";
import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { ACCOUNT, listenIn, renderApp, stubGeolocation, stubMe } from "../../test-utils";

type PublicReport = components["schemas"]["PublicReport"];

const RECEIVED =
  "Thank you. Your report is waiting for review. Nothing is shown to the public before a moderator has read it. " +
  "Reports about harassment or worrying conditions appear in the next month at the earliest, and only when there " +
  "are several in the same area.";
const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "Saddar",
  name_en: null,
  name_ur: null,
  lat: 34.00217,
  lon: 71.54093,
  near_area: "Cantonment",
  near_place: null,
};
const SADDAR_CELL = { lat: 34.00125, lon: 71.54125 };

const publicReport = (id: string, values: Partial<PublicReport> = {}): PublicReport => ({
  id,
  category: "poor_lighting",
  cell: { lat: 34.01125, lon: 71.55625 },
  month: "2026-11",
  time_band: "evening",
  verification: "unverified",
  ...values,
});

const refuse = (status: number, code: string, message: string) =>
  Response.json({ detail: { code, message } }, { status });
const signInRequired = () => refuse(401, "sign_in_required", "Please sign in first.");

type Answer<T> = (init: RequestInit) => T | Response | Promise<T | Response>;

/** A server that never answers. `runOut` ends the time that the page gives it. */
function stubTimeLimit() {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  return {
    timeout,
    noAnswer: ({ signal }: RequestInit) =>
      new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
    runOut: () => act(async () => limit.abort(new DOMException("The time is over.", "TimeoutError"))),
  };
}

function stubApi({
  send = () => Response.json({ message: RECEIVED }, { status: 201 }),
  list = () => [],
  place = SADDAR,
  me = "guest",
}: { send?: Answer<never>; list?: Answer<unknown[]>; place?: typeof SADDAR; me?: "guest" | "signed-in" } = {}) {
  let who: typeof me | "offline" = me;
  const sent: components["schemas"]["NewReport"][] = [];
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname } = new URL(String(input), "http://test");
    if (pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      return who === "signed-in" ? Response.json(ACCOUNT) : signInRequired();
    }
    let answer: unknown = signInRequired();
    if (pathname === "/api/places/search") answer = [place];
    if (pathname === "/api/reports" && init?.method === "GET") answer = await list(init);
    if (pathname === "/api/reports" && init?.method === "POST") {
      sent.push(JSON.parse(String(init.body)));
      answer = await send(init);
    }
    return answer instanceof Response ? answer : Response.json(answer);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { sent, fetchMock, setMe: (next: typeof who) => (who = next) };
}

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

/** With `browser`, she comes from the settings page, and `window.history.back()` works as in a browser. */
async function openPage(answers: Parameters<typeof stubApi>[0] = {}, browser?: "phone" | "wide") {
  const server = stubApi(answers);
  const app = renderApp(browser ? "/app/settings" : "/app/reports", { width: browser, browserHistory: !!browser });
  if (browser) {
    await screen.findByRole("heading", { level: 1 }, { timeout: 5000 });
    await act(() => app.router.navigate("/app/reports"));
  }
  await screen.findByRole("heading", { level: 1, name: "Community Reports" }, { timeout: 5000 });
  const map = await screen.findByRole("region", { name: "Map to choose the place" }, { timeout: 5000 });
  const main = within(screen.getByRole("main"));
  const { user } = app;
  const page = {
    ...app,
    ...server,
    map,
    main,
    choose: (name: string) => user.click(main.getByRole("radio", { name })),
    async searchSaddar() {
      await user.type(main.getByRole("combobox"), "saddar");
      await user.click(await main.findByRole("option"));
    },
    setDay: (day: string) => fireEvent.change(main.getByLabelText("Day"), { target: { value: day } }),
    press: () => user.click(main.getByRole("button", { name: "Send report" })),
    description: () => main.getByRole<HTMLTextAreaElement>("textbox", { name: /^What happened/ }),
    supporting: () => main.getByRole<HTMLTextAreaElement>("textbox", { name: /^Supporting details/ }),
    async fill(category = "Poor lighting") {
      await page.choose(category);
      await page.searchSaddar();
      page.setDay("2026-11-24");
      await page.choose("Evening");
    },
  };
  return page;
}

const sentHeading = () => screen.findByRole("heading", { name: "Your report was sent" });

/** `persisted`: the browser kept the page in its memory and shows it again. */
const comesBack = (persisted: boolean) => fireEvent(window, Object.assign(new Event("pageshow"), { persisted }));

// What leaves the browser

test("a report without an account holds the centre of the cell, not the point she pressed", async () => {
  const keys = vi.spyOn(QueryCache.prototype, "build");
  const browser = stubGeolocation();
  const { choose, description, fetchMock, map, press, router, sent, setDay, supporting, user } = await openPage();
  const historyBefore = window.history.length;
  await choose("Poor lighting");
  fireEvent.click(map, { clientX: 240, clientY: 130 }); // 34.00285, 71.52687
  setDay("2026-11-24");
  await choose("Evening");
  await user.type(description(), "  The lamp is off. ");
  await user.type(supporting(), "Since October.");
  await press();
  await sentHeading();
  expect(sent).toEqual([
    {
      category: "poor_lighting",
      point: { lat: 34.00375, lon: 71.52625 },
      happened_on: "2026-11-24",
      time_band: "evening",
      description: "The lamp is off.",
      supporting_text: "Since October.",
      extra_notes: "",
    },
  ]);

  const exact = /34\.0028|71\.5268/;
  const requests = fetchMock.mock.calls.map(([url, init]) => `${url} ${init?.body ?? ""}`);
  expect(requests.join("\n")).not.toMatch(exact);
  expect(JSON.stringify(keys.mock.calls.map(([, options]) => options.queryKey))).not.toMatch(exact);
  expect(JSON.stringify([router.state.location, { ...localStorage }, { ...sessionStorage }, document.cookie])).not.toMatch(exact);
  expect(window.history.length).toBe(historyBefore);
  expect(screen.getByRole("main").innerHTML).not.toMatch(exact);
  expect(browser.asked).not.toHaveBeenCalled(); // her own position is not needed
});

test("nothing in a report says who sends it, also when she is signed in", async () => {
  const { fetchMock, fill, press } = await openPage({ me: "signed-in" });
  await screen.findAllByRole("link", { name: `Signed in as ${ACCOUNT.display_name}` });
  await fill();
  await press();
  await sentHeading();
  const report = fetchMock.mock.calls.find(([url, init]) => url === "/api/reports" && init?.method === "POST");
  expect(report![1]!.credentials).toBe("omit"); // no session cookie
  expect([...new Headers(report![1]!.headers).keys()]).toEqual(["content-type"]);
  expect(JSON.stringify(report)).not.toContain(ACCOUNT.id);
});

test("a place from the search is also sent as the centre of its cell, and empty texts as nothing", async () => {
  const { fill, press, sent } = await openPage();
  await fill();
  await press();
  await sentHeading();
  expect(sent[0]).toMatchObject({ point: SADDAR_CELL, description: null, supporting_text: null });
});

test("the page shows the square that is sent, and says that the exact point is not", async () => {
  const { main, map, searchSaddar } = await openPage();
  expect(map.querySelector("path")).toBeNull();
  await searchSaddar();
  await waitFor(() => expect(map.querySelector("path")).not.toBeNull());
  expect(map.querySelector("path")!.classList).toContain("stroke-plum"); // else it is blue
  expect(map.querySelector("path")!.classList).not.toContain("leaflet-interactive"); // a press inside it is for the map
  const chosen = main.getByText(/^Chosen:/).closest("[role=status]")!;
  expect(chosen.textContent).toContain("Saddar");
  expect(chosen.textContent).toMatch(/about 250 m/);
  expect(chosen.textContent).toMatch(/only this square is sent/i);
  const before = map.querySelector("path")!.getAttribute("d");
  fireEvent.click(map, { clientX: 20, clientY: 20 });
  await waitFor(() => expect(map.querySelector("path")!.getAttribute("d")).not.toBe(before));
  expect(chosen.textContent).not.toContain("Saddar");
});

test("a chosen place goes when its name is edited, and a press on the map empties the search", async () => {
  const { main, map, press, searchSaddar, sent, user } = await openPage();
  await searchSaddar();
  const search = main.getByRole<HTMLInputElement>("combobox");
  await user.type(search, "x");
  expect(main.queryByText(/^Chosen:/)).toBeNull();
  await waitFor(() => expect(map.querySelector("path")).toBeNull());
  await press();
  expect(sent).toEqual([]);
  expect(main.getByText(/^Choose a place/)).toBeDefined();

  fireEvent.click(map, { clientX: 200, clientY: 150 });
  expect(search.value).toBe("");
  expect(main.getByText(/pressed on the map/)).toBeDefined();
});

test("a report does not go while the search field names something else than the chosen square", async () => {
  const { choose, fill, main, map, press, sent, user } = await openPage();
  await fill();
  fireEvent.click(map, { clientX: 20, clientY: 20 });
  const search = main.getByRole<HTMLInputElement>("combobox");
  await user.type(search, "sad"); // a new search. The square from the map is still the chosen one
  expect(main.getByText(/pressed on the map/)).toBeDefined();
  await press();
  expect(sent).toEqual([]);
  const error = "Choose one of the places found, or empty the search to keep the square on the map.";
  expect(main.getByText(error).id).toBe(search.getAttribute("aria-describedby")!.split(" ").at(-1));
  expect(document.activeElement).toBe(search);

  await user.clear(search);
  expect(main.queryByText(error)).toBeNull();
  await choose("Evening");
  await press();
  await sentHeading();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.point).not.toEqual(SADDAR_CELL);
});

test("a cell at the edge whose centre is outside the area is not chosen", async () => {
  const { main, press, searchSaddar, sent } = await openPage({ place: { ...SADDAR, lat: 34.07 } });
  await searchSaddar();
  expect(main.getByText(/at the edge of the area/)).toBeDefined();
  expect(main.queryByText(/^Chosen:/)).toBeNull();
  await press();
  expect(sent).toEqual([]);
});

test("the hidden field for bots cannot be reached by a person", async () => {
  const { main } = await openPage();
  const trap = document.querySelector<HTMLInputElement>("[name=extra_notes]")!;
  expect(trap.closest("[hidden]")).not.toBeNull();
  expect(trap.autocomplete).toBe("off");
  expect(trap.tabIndex).toBe(-1);
  expect(main.queryByRole("textbox", { name: /extra notes/i })).toBeNull();
});

test("the browser does not remember what she typed", async () => {
  const { description } = await openPage();
  expect(description().form!.getAttribute("autocomplete")).toBe("off");
});

test("the browser does not check the spelling of her texts, because some send them to their maker for it", async () => {
  const { description, supporting } = await openPage();
  for (const field of [description(), supporting()]) expect(field.getAttribute("spellcheck")).toBe("false");
});

// Filling it in

test("both texts are optional and carry the hint about names", async () => {
  const { description, supporting } = await openPage();
  for (const field of [description(), supporting()]) {
    const hint = document.getElementById(field.getAttribute("aria-describedby")!)!.textContent;
    expect(hint).toContain("Do not include names, phone numbers or number plates.");
    expect(field.labels![0]!.textContent).toContain("optional");
  }
});

test("the calendar ends today in Peshawar and starts a year earlier", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T20:00:00Z") }); // already the 26th in Peshawar
  onTestFinished(() => void vi.useRealTimers());
  const { main } = await openPage();
  const day = main.getByLabelText<HTMLInputElement>("Day");
  expect([day.min, day.max]).toEqual(["2025-12-26", "2026-12-26"]);
});

test("missing answers are named, the focus goes to the first, and nothing is sent", async () => {
  const { choose, main, press, searchSaddar, sent, setDay } = await openPage();
  await press();
  expect(sent).toEqual([]);
  expect(document.activeElement).toBe(main.getByRole("radio", { name: "Poor lighting" }));
  const errors = [/Choose what the report is about/, /Choose a place/, /Choose the day/, /Choose the part of the day/];
  for (const error of errors) expect(main.getByText(error)).toBeDefined();
  const about = main.getByRole("radiogroup", { name: "What is it about?" });
  expect(about.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(about.getAttribute("aria-describedby")!)!.textContent).toMatch(/Choose what/);

  await choose("Poor lighting");
  expect(main.queryByText(errors[0]!)).toBeNull(); // gone as soon as it is fine
  await press();
  expect(document.activeElement).toBe(main.getByRole("combobox"));
  await searchSaddar();
  await press();
  expect(document.activeElement).toBe(main.getByLabelText("Day"));
  setDay("2026-11-24");
  await press();
  expect(document.activeElement).toBe(main.getByRole("radio", { name: "Morning" }));
  await choose("Night");
  await press();
  await sentHeading();
  expect(sent).toHaveLength(1);
});

test("a text that is too long is not cut off", async () => {
  const { description, fill, main, press, sent } = await openPage();
  await fill();
  fireEvent.change(description(), { target: { value: "ا".repeat(1043) } });
  await press();
  expect(sent).toEqual([]);
  expect(main.getByText(/This text has 1,043 characters/).textContent).toContain("1,000");
  expect(document.activeElement).toBe(description());
  expect(description().value).toHaveLength(1043);
});

test("characters are counted as the server does, without the spaces around a text", async () => {
  const { description, fill, main, press, sent, supporting } = await openPage();
  await fill();
  fireEvent.change(supporting(), { target: { value: "𞤀".repeat(501) } }); // JavaScript counts two for each
  await press();
  expect(main.getByText(/This text has 501 characters/)).toBeDefined();
  fireEvent.change(supporting(), { target: { value: `  ${"𞤀".repeat(500)}\n` } });
  fireEvent.change(description(), { target: { value: ` ${"𞤀".repeat(1000)} ` } });
  await press();
  await sentHeading();
  expect([...sent[0]!.description!]).toHaveLength(1000);
  expect([...sent[0]!.supporting_text!]).toHaveLength(500);
});

test("before she sends, she reads what the public will see and that a report cannot be taken back", async () => {
  const { choose, main } = await openPage();
  const words = () => main.getByRole("button", { name: "Send report" }).parentElement!.textContent!;
  await choose("Poor lighting");
  expect(words()).toMatch(/If a moderator approves your report, everyone can see/);
  expect(words()).toMatch(/Only moderators and whoever runs SheRoute can see the day\./);
  expect(main.getByText(/Only moderators and whoever runs SheRoute can read these two texts\./)).toBeDefined();
  expect(words()).not.toMatch(/next month|three or more/);
  for (const kind of ["Street harassment", "Worrying conditions"]) {
    await choose(kind);
    expect(words()).toMatch(/in the next month at the earliest/);
    expect(words()).toMatch(/only when there are three or more .* in the same square/);
    expect(words()).toMatch(/may never appear/);
  }
  for (const kind of ["Street harassment", "Something else"]) {
    await choose(kind);
    expect(words()).toMatch(/cannot change your report or take it back/);
    expect(words()).toMatch(/cannot show it to you again/);
  }
});

// Leaving

test.each(["description", "supporting"] as const)("with a text in %s, leaving asks, and Leave is one press", async (field) => {
  const page = await openPage({}, "wide");
  const { router, user } = page;
  await user.type(page[field](), "Two men followed me.");
  const link = () => screen.getByRole("link", { name: "SafeRoute" });
  await user.click(link());
  const dialog = await screen.findByRole("dialog", { name: "Leave this page?" });
  expect(dialog.textContent).toContain("What you typed is not saved.");
  expect(dialog.textContent).not.toMatch(/report|harass/i); // somebody may look at the screen with her
  expect(router.state.location.pathname).toBe("/app/reports");

  await user.click(within(dialog).getByRole("button", { name: "Stay" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(page[field]().value).toBe("Two men followed me.");
  expect(document.activeElement).toBe(link());

  await user.click(link());
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Leave" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByDisplayValue("Two men followed me.")).toBeNull(); // also while the next page still loads
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
});

test("the second tap of a double tap on a tab does not press Leave", async () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  onTestFinished(() => void vi.useRealTimers());
  const { description, router, user } = await openPage({}, "phone");
  await user.type(description(), "Two men followed me.");
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  const leave = await screen.findByRole("button", { name: "Leave" });
  vi.advanceTimersByTime(499);
  await user.click(leave); // on a phone it lies over the tab
  expect(screen.getByRole("dialog", { name: "Leave this page?" })).toBeDefined();
  expect(description().value).toBe("Two men followed me.");
  vi.advanceTimersByTime(1);
  await user.click(leave);
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
});

test("with the keyboard, Leave reacts at once", async () => {
  vi.useFakeTimers({ toFake: ["performance"] }); // the time stands still
  onTestFinished(() => void vi.useRealTimers());
  const { description, router, user } = await openPage({}, "phone");
  await user.type(description(), "Two men followed me.");
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  await screen.findByRole("dialog", { name: "Leave this page?" });
  await user.keyboard("{Tab}{Tab}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Leave" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
});

test("while a report is on its way, the question does not say that nothing is saved", async () => {
  let arrive!: (reply: Response) => void;
  const { description, fill, press, user } = await openPage(
    { send: () => new Promise<Response>((resolve) => (arrive = resolve)) },
    "wide",
  );
  await fill();
  await user.type(description(), "The lamp is off.");
  await press();
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  const dialog = await screen.findByRole("dialog", { name: "Leave this page?" });
  expect(dialog.textContent).toContain("What you typed may already have been sent.");
  expect(dialog.textContent).not.toContain("not saved");
  expect(dialog.textContent).not.toMatch(/report/i); // somebody may look at the screen with her
  await act(async () => arrive(refuse(429, "rate_limited", "Too many requests.")));
  await waitFor(() => expect(dialog.textContent).toContain("What you typed is not saved."));
  expect(dialog.textContent).not.toContain("already");
});

test("the Back button asks too, and Leave goes back", async () => {
  const { description, router, user } = await openPage({}, "phone");
  await user.type(description(), "Two men followed me.");
  window.history.back();
  await screen.findByRole("dialog", { name: "Leave this page?" });
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(window.location.pathname).toBe("/app/reports"));
  expect(description().value).toBe("Two men followed me.");

  window.history.back();
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/settings"));
  expect(window.location.pathname).toBe("/app/settings");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Back closes the Emergency panel and the More menu without a question, and a page in the menu asks", async () => {
  const { description, router, user } = await openPage({}, "phone");
  await user.type(description(), "Two men followed me.");
  for (const button of ["Emergency", "More"]) {
    await user.click(screen.getByRole("button", { name: button }));
    expect(screen.getByRole("dialog", { name: /numbers|pages/ })).toBeDefined();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.state.location.pathname).toBe("/app/reports");
  }
  await user.click(screen.getByRole("button", { name: "More" }));
  await user.click(screen.getByRole("link", { name: "Settings & Privacy" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Leave this page?" }));
  fireEvent.click(dialog.getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/settings"));
  expect(window.location.pathname).toBe("/app/settings");
  window.history.back(); // one step
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/reports"));
});

test("nothing asks without a text, for the same page, when the browser itself leaves, or after sending", async () => {
  const { description, fill, press, router, user } = await openPage({}, "wide");
  await fill("Street harassment");
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
  await act(() => router.navigate("/app/reports"));
  await screen.findByRole("region", { name: "Map to choose the place" }, { timeout: 5000 });

  await fill("Street harassment");
  await user.type(description(), "Two men followed me.");
  await act(() => router.navigate("/app/reports#send-heading"));
  expect(screen.queryByRole("dialog")).toBeNull();
  const browserLeaves = new Event("beforeunload", { cancelable: true });
  fireEvent(window, browserLeaves);
  expect(browserLeaves.defaultPrevented).toBe(false);
  await press();
  await sentHeading();
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("when the browser brings the page back from its own memory, the answers are gone", async () => {
  const { description, fill, main, user } = await openPage();
  await fill("Street harassment");
  await user.type(description(), "Two men followed me.");
  comesBack(false); // also comes after every normal load
  expect(description().value).toBe("Two men followed me.");
  comesBack(true);
  expect(description().value).toBe("");
  expect(main.getByRole<HTMLInputElement>("combobox").value).toBe("");
  expect(main.getByLabelText<HTMLInputElement>("Day").value).toBe("");
  expect(main.queryByRole("radio", { checked: true })).toBeNull();
  expect(main.queryByText(/^Chosen:/)).toBeNull();
});

test("when the browser brings the page back from its own memory, nobody sees that a report was sent", async () => {
  const { description, fill, main, press } = await openPage();
  await fill("Street harassment");
  await press();
  await sentHeading();
  comesBack(false);
  expect(main.getByRole("heading", { name: "Your report was sent" })).toBeDefined();
  comesBack(true);
  expect(main.queryByRole("heading", { name: /was sent|Support contacts/ })).toBeNull();
  expect(main.queryByRole("link", { name: /^Call/ })).toBeNull();
  expect(main.getByRole("heading", { name: "Send a report" })).toBeDefined();
  expect(description().value).toBe("");
  expect(main.queryByRole("radio", { checked: true })).toBeNull();
});

test("a reply that arrives after the page came back does not show that a report was sent", async () => {
  let arrive!: (reply: Response) => void;
  const { description, fill, main, press } = await openPage({
    send: () => new Promise<Response>((resolve) => (arrive = resolve)),
  });
  await fill("Street harassment");
  await press();
  comesBack(true);
  await act(async () => arrive(Response.json({ message: RECEIVED }, { status: 201 })));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(main.queryByRole("heading", { name: "Your report was sent" })).toBeNull();
  expect(description().value).toBe("");
});

test("a reply that arrives in the same moment as the page does not show that a report was sent", async () => {
  let arrive!: (reply: Response) => void;
  const { description, fill, main, press } = await openPage({
    send: () => new Promise<Response>((resolve) => (arrive = resolve)),
  });
  await fill("Street harassment");
  await press();
  await act(async () => {
    arrive(Response.json({ message: RECEIVED }, { status: 201 }));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await new Promise((resolve) => setTimeout(resolve, 20)); // React waits with its work until the end of `act`
  });
  expect(main.queryByRole("heading", { name: "Your report was sent" })).toBeNull();
  expect(description().value).toBe("");
});

// Sending

test("the confirmation says that the report waits for review and what appears when", async () => {
  const { fill, main, press } = await openPage();
  await fill();
  await press();
  expect(document.activeElement).toBe(await sentHeading());
  const text = screen.getByRole("main").textContent!;
  expect(text).toContain("Your report is waiting for review.");
  expect(text).toMatch(/harassment or worrying conditions appear in the next month at the earliest/);
  expect(text).toMatch(/only when there are several in the same area/);
  expect(text).toMatch(/nobody will come because of it/);
  expect(text).toMatch(/cannot say when/);
  expect(text).not.toMatch(/may never appear/); // only for the two sensitive kinds
  expect(main.queryByRole("textbox")).toBeNull();

  await userPressesAnother();
  expect(main.getByRole<HTMLInputElement>("radio", { name: "Poor lighting" }).checked).toBe(false);
  expect(main.getByRole<HTMLInputElement>("combobox").value).toBe("");
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Send a report" }));

  async function userPressesAnother() {
    fireEvent.click(main.getByRole("button", { name: "Send another report" }));
    await main.findByRole("combobox");
  }
});

test.each(["Street harassment", "Worrying conditions"])("%s: the confirmation says that it may never appear", async (kind) => {
  const { fill, press } = await openPage();
  await fill(kind);
  await press();
  await sentHeading();
  const text = screen.getByRole("main").textContent!;
  expect(text).toMatch(/three or more/);
  expect(text).toMatch(/may never appear/);
});

test("a report about street harassment also shows the support contacts, before and after sending", async () => {
  const { choose, fill, main, press, user } = await openPage();
  await choose("Poor lighting");
  expect(main.queryByText("Show support contacts")).toBeNull();
  await fill("Street harassment");
  await user.click(main.getByText("Show support contacts"));
  expect(main.getByText(/SheRoute does not contact these services for you/)).toBeDefined();
  expect(main.getByRole("link", { name: /^Call Bolo helpline for women/ }).getAttribute("href")).toBe("tel:080022227");
  await press();
  await sentHeading();
  expect(main.getByRole("heading", { name: "Support contacts" })).toBeDefined();
  expect(main.getByRole("link", { name: /^Call Bolo helpline for women/ })).toBeDefined();
});

test("a phone number stays on one line in both lists of support contacts", async () => {
  // She reads it aloud or dials it on another phone. The number shrinks with the column of its list instead.
  // The sizes were measured at 320 px with 200% text for up to 10 characters. Measure again for a longer number.
  expect(Math.max(...contacts.map(({ number }) => number.length))).toBeLessThanOrEqual(10);
  const { fill, main, press, user } = await openPage();
  const check = () => {
    const numbers = main.getAllByRole("link", { name: /^Call / });
    expect(numbers).toHaveLength(contacts.length);
    for (const number of numbers) {
      expect(number.className).toContain("whitespace-nowrap");
      expect(number.closest(".\\@container")).not.toBeNull();
    }
  };
  await fill("Street harassment");
  await user.click(main.getByText("Show support contacts"));
  check();
  await press();
  await sentHeading();
  check();
});

test("another report does not show the support contacts", async () => {
  const { fill, main, press } = await openPage();
  await fill();
  await press();
  await sentHeading();
  expect(main.queryByRole("link", { name: /^Call/ })).toBeNull();
});

const FAILURES: [string, Answer<never>, RegExp][] = [
  ["offline", () => Promise.reject(new TypeError("Failed to fetch")), /could not reach SheRoute.*may not have arrived/s],
  ["422", () => refuse(422, "invalid_input", "This date and time are in the future."), /was not sent.*in the future/s],
  ["429", () => refuse(429, "rate_limited", "Too many requests."), /was not sent.*Too many requests/s],
  ["401", signInRequired, /was not sent/],
  ["500", () => refuse(500, "server_error", "Something went wrong."), /Something went wrong.*may not have arrived/s],
  ["a broken gateway", () => new Response("<h1>Bad gateway</h1>", { status: 502 }), /counts only once if you do not change/],
];

test.each(FAILURES)("%s: everything she typed stays, and she can send it again", async (failure, answer, words) => {
  let works = false;
  const { description, fill, main, map, press, sent, supporting, user } = await openPage({
    send: (init) => (works ? Response.json({ message: RECEIVED }, { status: 201 }) : answer(init)),
  });
  await fill("Street harassment");
  await user.type(description(), "Two men followed me.");
  await user.type(supporting(), "It happens every week.");
  await press();
  expect((await main.findByRole("alert")).textContent).toMatch(words);
  const button = main.getByRole("button", { name: "Send report" });
  expect(document.activeElement).toBe(failure === "422" ? main.getByLabelText("Day") : button);
  expect(description().value).toBe("Two men followed me.");
  expect(supporting().value).toBe("It happens every week.");
  expect(main.getByRole<HTMLInputElement>("combobox").value).toBe("Saddar");
  expect(main.getByLabelText<HTMLInputElement>("Day").value).toBe("2026-11-24");
  for (const name of ["Street harassment", "Evening"]) {
    expect(main.getByRole<HTMLInputElement>("radio", { name }).checked).toBe(true);
  }
  expect(main.getByRole("region", { name: "Map to choose the place" })).toBe(map);

  works = true;
  await press();
  await sentHeading();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

/** Sends a report that fails, and then presses a link. Returns the words of the question. */
async function leaveAfter(send: Answer<never>) {
  const { description, fill, main, press, user } = await openPage({ send }, "wide");
  await fill();
  await user.type(description(), "The lamp is off.");
  await press();
  await main.findByText("Everything you typed is still here.");
  await user.click(screen.getByRole("link", { name: "SafeRoute" }));
  return (await screen.findByRole("dialog", { name: "Leave this page?" })).textContent;
}

test.each(FAILURES.filter(([name]) => /offline|500|gateway/.test(name)))(
  "%s: nobody knows whether the report arrived, and the question before leaving says so",
  async (_, answer) => {
    const words = await leaveAfter(answer);
    expect(words).toContain("What you typed may already have been sent.");
    expect(words).not.toContain("not saved");
  },
);

test.each(FAILURES.filter(([name]) => /422|429|401/.test(name)))(
  "%s: the report was refused, and the question before leaving says that nothing is saved",
  async (_, answer) => {
    const words = await leaveAfter(answer);
    expect(words).toContain("What you typed is not saved.");
    expect(words).not.toContain("already");
  },
);

test("after an unclear attempt, a refusal of the next one does not deny that the first may have arrived", async () => {
  const words = "This date and time are in the future. Please check them and try again.";
  const answers = [() => refuse(422, "invalid_input", words), () => Promise.reject(new TypeError("Failed to fetch"))];
  const { description, fill, main, press, setDay, user } = await openPage({ send: () => answers.pop()!() }, "wide");
  await fill();
  await user.type(description(), "The lamp is off.");
  await press();
  expect((await main.findByRole("alert")).textContent).toMatch(/may not have arrived/);
  setDay("2026-12-31");
  await press();
  const alert = await main.findByText(/in the future/, { selector: "[role=alert] *" });
  expect(alert.textContent).toBe(`This version was not sent. An earlier one may have arrived. ${words}`);

  const question = async () => {
    await user.click(screen.getByRole("link", { name: "SafeRoute" }));
    const { textContent } = await screen.findByRole("dialog", { name: "Leave this page?" });
    await user.keyboard("{Escape}");
    return textContent;
  };
  expect(await question()).toContain("What you typed may already have been sent.");
  setDay("2026-11-24"); // takes the refusal away
  expect(main.queryByRole("alert")).toBeNull();
  expect(await question()).toContain("What you typed may already have been sent.");
});

test("a date that the server refuses is marked, and the focus goes there", async () => {
  const words = "This date and time are in the future. Please check them and try again.";
  const { choose, fill, main, press, setDay } = await openPage({ send: () => refuse(422, "invalid_input", words) });
  await fill();
  await press();
  const day = main.getByLabelText("Day");
  await waitFor(() => expect(document.activeElement).toBe(day));
  expect(day.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(day.getAttribute("aria-describedby")!)!.textContent).toBe(words);
  setDay("2026-11-23");
  expect(day.getAttribute("aria-invalid")).toBeNull(); // nobody knows yet whether the new day is fine
  expect(main.queryByRole("alert")).toBeNull();

  await press();
  await waitFor(() => expect(day.getAttribute("aria-invalid")).toBe("true"));
  await choose("Morning"); // the day can be fine and the part of it still ahead
  expect(day.getAttribute("aria-invalid")).toBeNull();
});

test("a server that never answers gets 20 seconds, and then she can send it again", async () => {
  const { noAnswer, runOut, timeout } = stubTimeLimit();
  const { description, fill, main, press, user } = await openPage({ send: noAnswer });
  await fill();
  await user.type(description(), "The lamp is off.");
  await press();
  expect(timeout).toHaveBeenCalledExactlyOnceWith(20_000);
  const button = main.getByRole("button", { name: "Send report" });
  expect(button.getAttribute("aria-busy")).toBe("true");
  await runOut();
  expect((await main.findByRole("alert")).textContent).toMatch(/could not reach SheRoute.*may not have arrived/s);
  expect(button.getAttribute("aria-busy")).not.toBe("true");
  expect(description().value).toBe("The lamp is off.");
});

test("while it is being sent, a second press does nothing and the fields do not change", async () => {
  let arrive!: (reply: Response) => void;
  const { description, fill, main, press, sent } = await openPage({
    send: () => new Promise<Response>((resolve) => (arrive = resolve)),
  });
  await fill();
  const fields = description().closest("[inert]");
  expect(fields).toBeNull();
  await press();
  await press();
  fireEvent.submit(description().form!);
  expect(sent).toHaveLength(1);
  expect(description().closest("[inert]")).not.toBeNull(); // else a change now would be lost without a word
  expect(main.getByRole("button", { name: "Send report" }).getAttribute("aria-busy")).toBe("true");
  await act(async () => arrive(Response.json({ message: RECEIVED }, { status: 201 })));
  await sentHeading();
});

test("the end of the session and a failed check leave the form as it is", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { description, fetchMock, fill, main, map, setMe, user } = await openPage({ me: "signed-in" });
  await fill("Street harassment");
  await user.type(description(), "Two men followed me.");
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {})); // finds that the session is over
  setMe("offline");
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 120_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1));
  expect(description().value).toBe("Two men followed me.");
  expect(main.getByRole<HTMLInputElement>("combobox").value).toBe("Saddar");
  expect(main.getByRole<HTMLInputElement>("radio", { name: "Street harassment" }).checked).toBe(true);
  expect(main.getByRole("region", { name: "Map to choose the place" })).toBe(map);
});

test("the page starts with the Emergency button, and says that nobody comes because of a report", async () => {
  const { main } = await openPage();
  const notice = main.getByRole("heading", { level: 1 }).nextElementSibling!.textContent!;
  expect(notice).toContain("Emergency button");
  expect(notice).toMatch(/nobody comes because of/);
  expect(screen.getByRole("main").textContent).not.toMatch(/\b(15|1122|1043|1099|911)\b/);
});

// The approved reports

test("the list shows kind, month, part of the day and a verification badge, with both words explained", async () => {
  const { main } = await openPage({
    list: () => [publicReport("a", { verification: "verified" }), publicReport("b", { category: "street_harassment", month: "2026-10", time_band: "night" })],
  });
  const [first, second] = (await main.findAllByRole("article")).map((item) => within(item));
  expect(first!.getByRole("heading", { name: "Poor lighting" })).toBeDefined();
  expect(first!.getByText("Verified")).toBeDefined();
  expect(first!.getByText("November 2026, evening")).toBeDefined();
  expect(second!.getByRole("heading", { name: "Street harassment" })).toBeDefined();
  expect(second!.getByText("Unverified")).toBeDefined();
  expect(second!.getByText("October 2026, night")).toBeDefined();
  expect(main.getByText(/checked it against a second source/)).toBeDefined();
  expect(main.getByText(/without an independent check/)).toBeDefined();
  expect(main.getByText(/does not mean lower risk/)).toBeDefined();
  expect(main.getByText(/only when there are several in the same area/)).toBeDefined();
});

test("a report in the list can show its square on a map, one at a time", async () => {
  const { main, user } = await openPage({ list: () => [publicReport("a"), publicReport("b")] });
  const [first, second] = (await main.findAllByRole("article")).map((item) => within(item));
  const name = { name: "Map of the square of this report" };
  await user.click(first!.getByRole("button", { name: /^Show/ }));
  expect((await first!.findByRole("region", name)).querySelector("path")).not.toBeNull();
  await user.click(second!.getByRole("button", { name: /^Show/ }));
  expect(await second!.findByRole("region", name)).toBeDefined();
  expect(first!.queryByRole("region", name)).toBeNull();
  await user.click(second!.getByRole("button", { name: /^Hide/ }));
  expect(second!.queryByRole("region", name)).toBeNull();
});

test("an empty list does not say that nothing happens", async () => {
  const { main } = await openPage();
  expect(await main.findByText("No approved reports yet")).toBeDefined();
  expect(main.getByText("Approved reports appear here.")).toBeDefined(); // it promises none to her
  expect(main.getByText(/does not mean lower risk/)).toBeDefined();
});

test("a list that fails can be loaded again and leaves the form alone", async () => {
  let works = false;
  const { description, main, user } = await openPage({
    list: () => (works ? [publicReport("a")] : Promise.reject(new TypeError("Failed to fetch"))),
  });
  await user.type(description(), "The lamp is off.");
  expect((await main.findByRole("alert")).textContent).toContain("We could not reach SheRoute.");
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await main.findByRole("article")).toBeDefined();
  expect(description().value).toBe("The lamp is off.");
});

test.each<[string, unknown[], string]>([
  ["the old list stays", [publicReport("a")], "1 approved report, newest month first"],
  ["an empty list is not the newest either", [], "No approved reports yet"],
])("when the newest reports do not load, %s, and the page says from when it is", async (_, reports, words) => {
  let answer: Answer<unknown[]> = () => reports;
  const { main, user } = await openPage({ list: (init) => answer(init) });
  await main.findByText(words);
  const said = listenIn(screen.getByRole("main"));
  const hears = async (message: RegExp) => {
    await waitFor(() => expect(said).toHaveLength(1));
    expect(said.splice(0)[0]).toMatch(message);
  };

  answer = () => Promise.reject(new TypeError("Failed to fetch"));
  act(() => focusManager.onFocus()); // she comes back to the tab
  await hears(/^The newest reports did not load ?This list shows what it had at \d\d:\d\d\. We could not reach SheRoute\./);
  expect(main.getByText(words)).toBeDefined();

  let finish!: (reply: unknown[]) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  await user.click(main.getByRole("button", { name: "Try again" }));
  await hears(/^Loading the newest: reports\.$/);
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Approved reports" }));
  expect(main.queryByRole("alert")).toBeNull();
  await act(async () => finish(reports)); // the same ones, so nothing else on the page changes
  await hears(/^The newest have loaded: reports\.$/);
  expect(main.getByText(words)).toBeDefined();
});

test("a long list comes in parts", async () => {
  const { main, user } = await openPage({ list: () => Array.from({ length: 25 }, (_, i) => publicReport(`r${i}`)) });
  expect(await main.findAllByRole("article")).toHaveLength(20);
  expect(main.getByText(/^25 approved reports/)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Show more reports" }));
  const items = main.getAllByRole("article");
  expect(items).toHaveLength(25);
  expect(document.activeElement).toBe(within(items[20]!).getByRole("heading")); // the button is gone
});
