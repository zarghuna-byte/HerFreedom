import { QueryCache } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { ACCOUNT, renderApp, stubGeolocation, stubMe } from "../../test-utils";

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

type Answer<T> = () => T | Response | Promise<T | Response>;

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
    if (pathname === "/api/reports" && init?.method === "GET") answer = await list();
    if (pathname === "/api/reports" && init?.method === "POST") {
      sent.push(JSON.parse(String(init.body)));
      answer = await send();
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

async function openPage(answers: Parameters<typeof stubApi>[0] = {}) {
  const server = stubApi(answers);
  const app = renderApp("/app/reports");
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
  await user.type(search, "sad"); // only a new search. The square from the map is still the chosen one
  expect(main.getByText(/pressed on the map/)).toBeDefined();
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
  expect(main.getByRole("link", { name: /^Call Bolo helpline for women/ }).getAttribute("href")).toBe("tel:080022227");
  await press();
  await sentHeading();
  expect(main.getByRole("heading", { name: "Support contacts" })).toBeDefined();
  expect(main.getByRole("link", { name: /^Call Bolo helpline for women/ })).toBeDefined();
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
  ["a broken gateway", () => new Response("<h1>Bad gateway</h1>", { status: 502 }), /may not have arrived/],
];

test.each(FAILURES)("%s: everything she typed stays, and she can send it again", async (_, answer, words) => {
  let works = false;
  const { description, fill, main, map, press, sent, supporting, user } = await openPage({
    send: () => (works ? Response.json({ message: RECEIVED }, { status: 201 }) : answer()),
  });
  await fill("Street harassment");
  await user.type(description(), "Two men followed me.");
  await user.type(supporting(), "It happens every week.");
  await press();
  expect((await main.findByRole("alert")).textContent).toMatch(words);
  expect(document.activeElement).toBe(main.getByRole("button", { name: "Send report" }));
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
  await act(() => api.get("/api/trips").catch(() => {})); // finds that the session is over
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

test("a long list comes in parts", async () => {
  const { main, user } = await openPage({ list: () => Array.from({ length: 25 }, (_, i) => publicReport(`r${i}`)) });
  expect(await main.findAllByRole("article")).toHaveLength(20);
  expect(main.getByText(/^25 approved reports/)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Show more reports" }));
  const items = main.getAllByRole("article");
  expect(items).toHaveLength(25);
  expect(document.activeElement).toBe(within(items[20]!).getByRole("heading")); // the button is gone
});
