import { MutationCache, QueryCache } from "@tanstack/react-query";
import { act, fireEvent, isInaccessible, screen, waitFor, within } from "@testing-library/react";
import { Map as LeafletMap } from "leaflet";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { roomForSign } from "../../components/maps/room";
import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { routeOnScreen } from "../../components/chatbot/route-facts";
import { ACCOUNT, comeBackToTheTab, largeText, renderApp, stubGeolocation, stubMe } from "../../test-utils";

type Schemas = components["schemas"];
type Question = Schemas["RouteCompareRequest"];
type Answer = Schemas["RouteCompareResponse"];
type Option = Schemas["RouteOption"];

const DISCLAIMER = "This comparison uses mapped data that is incomplete. It is not a guarantee of safety.";
const NO_EXPOSURE = "SheRoute does not have enough incident records for Leeds to compare routes this way.";
const SHARED_LIMIT = "Some real roads are missing from the map data, so there may be other ways to go.";

const place = (id: string, name: string, lat: number, lon: number, name_en: string | null = null) => ({
  id,
  kind: "suburb",
  name,
  name_en,
  name_ur: null,
  lat,
  lon,
  near_area: null,
  near_place: null,
});
const SADDAR = place("node-9", "Saddar", 53.802, -1.51);
const HAYATABAD = place("node-8", "حیات آباد", 53.782, -1.61, "Hayatabad");
const HERE = { lat: 53.8123, lon: -1.5068 };

const evidence: Schemas["Evidence"] = {
  source: "OpenStreetMap",
  collected_on: "2026-12-25",
  coverage: 0.27,
  level: "low",
  note: "Volunteers make this map.",
};

const indicator = (key: string, label: string, plain: string, available = true): Schemas["Indicator"] => ({
  key,
  label,
  available,
  value: available ? 27 : null,
  unit: "%",
  plain,
  why: `Reason for ${key}.`,
  evidence,
});

const segment = (name: string | null, values: Partial<Schemas["RouteSegment"]> = {}): Schemas["RouteSegment"] => ({
  name,
  length_m: 320,
  highway: "residential",
  walkway: "unknown",
  lit: "unknown",
  geometry: [
    { lat: 53.8, lon: -1.55 },
    { lat: 53.8, lon: -1.54 },
  ],
  ...values,
});

function option(id: Option["id"], values: Partial<Option> = {}): Option {
  return {
    id,
    matched_preferences: [],
    distance_m: 7066,
    duration_s: 5653,
    indicators: [
      indicator("reports", "Community reports", "No local reports here. That does not mean lower risk.", false),
      indicator("lighting", "Street lighting", "The map does not say if there is street lighting on this route.", false),
      indicator("pedestrian", "Mapped walkways", "3% of this route has a mapped walkway. For 97% the map does not say.", false),
      indicator("facilities", "Facilities by the route", "The map shows 2 hospitals within 150 m of this route."),
      indicator("coverage", "Map details on this route", "The map has walkway details for 3% of this route and lighting details for 0%."),
    ],
    why: [`Difference of ${id}.`],
    limitations: [`Limit of ${id}.`, SHARED_LIMIT],
    segments: [segment(`Street of ${id}`)],
    facilities: [],
    directions: [],
    collisions: null,
    ...values,
  };
}

const POLICE: Schemas["FacilityOut"] = {
  id: "node-1",
  type: "police",
  name: "Tehkal Police Station",
  name_en: null,
  name_ur: null,
  lat: 53.804,
  lon: -1.545,
  phone: null,
  opening_hours: null,
  osm_url: "https://www.openstreetmap.org/node/1",
  label: "Tehkal Police Station",
  distance_m: 40,
  directions_url: "https://www.openstreetmap.org/directions?to=34.0%2C71.5",
  evidence,
};

const A = option("A", {
  matched_preferences: ["balanced"],
  limitations: [
    'Recommended means that this route matches the preference you chose, "balanced". It says nothing about safety.',
    "Limit of A.",
    SHARED_LIMIT,
  ],
  segments: [
    segment("Jamrud Road", { walkway: "yes", lit: "yes" }),
    segment("شارع پشاور", { walkway: "no", lit: "no", length_m: 1234 }),
    segment(null),
  ],
  facilities: [POLICE],
});
const B = option("B", { matched_preferences: ["shortest"], distance_m: 6400, duration_s: 5120 });
const C = option("C", { distance_m: 7900, duration_s: 6320, why: [] });

const ANOTHER_ACCOUNT =
  "Another account is signed in on this device now. To go on with your own, please sign in again.";

const answerOf = (options: Option[], values: Partial<Answer> = {}): Answer => ({
  options,
  recommended_id: "A",
  unavailable_preferences: [{ preference: "lower_exposure", reason: NO_EXPOSURE }],
  disclaimer: DISCLAIMER,
  ranking: null,
  sources: [],
  ...values,
});

const refuse = (status: number, code: string, message: string) => Response.json({ detail: { code, message } }, { status });

type Reply = Answer | Response | Promise<Answer | Response>;

function stubApi({
  compare = () => answerOf([A, B, C]),
  me = "guest",
  account = ACCOUNT,
}: { compare?: (question: Question) => Reply; me?: "guest" | "signed-in"; account?: typeof ACCOUNT } = {}) {
  let who: typeof me | "offline" = me;
  const asked: { question: Question; signal: AbortSignal }[] = [];
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), "http://test");
    if (url.pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      if (who === "signed-in") return Response.json(account);
    }
    if (url.pathname === "/api/places/search") {
      return Response.json(url.searchParams.get("q")!.startsWith("sad") ? [SADDAR] : [HAYATABAD]);
    }
    if (url.pathname === "/api/routes/compare") {
      const question = JSON.parse(String(init!.body)) as Question;
      asked.push({ question, signal: init!.signal! });
      const answer = await compare(question);
      return answer instanceof Response ? answer : Response.json(answer);
    }
    return refuse(401, "sign_in_required", "Please sign in first.");
  });
  vi.stubGlobal("fetch", fetchMock);
  return { asked, fetchMock, setMe: (next: typeof who) => (who = next) };
}

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

async function openPage(answers: Parameters<typeof stubApi>[0] = {}, options?: Parameters<typeof renderApp>[1]) {
  const browser = stubGeolocation();
  const server = stubApi(answers);
  const app = renderApp("/app/route", options);
  await screen.findByRole("heading", { level: 1, name: "SafeRoute" });
  const map = await screen.findByRole("region", { name: "Map of your routes" }, { timeout: 5000 });
  const main = within(screen.getByRole("main"));
  const { user } = app;
  const field = (name: "Start" | "Destination") => main.getByRole<HTMLInputElement>("combobox", { name });
  const press = (name: string | RegExp) => user.click(main.getByRole("button", { name }));
  return {
    ...app,
    ...server,
    browser,
    map,
    main,
    field,
    press,
    async search(name: "Start" | "Destination", text: string) {
      await user.type(field(name), text);
      await user.click(await main.findByRole("option"));
    },
    pressMap: (x = 200, y = 150) => fireEvent.click(map, { clientX: x, clientY: y }),
    /** Two presses on the map give the start and the destination. */
    chooseBoth() {
      fireEvent.click(map, { clientX: 100, clientY: 150 });
      fireEvent.click(map, { clientX: 300, clientY: 150 });
    },
    compare: () => press("Find routes"),
    cards: () => main.findAllByRole("article"),
  };
}

async function openWithAnswer(...args: Parameters<typeof openPage>) {
  const page = await openPage(...args);
  page.chooseBoth();
  await page.compare();
  await page.cards();
  return page;
}

const card = (id: string) => within(screen.getByRole("article", { name: `Option ${id}` }));
const pageText = () => screen.getByRole("main").textContent;
const points = ({ origin, destination }: Question) => [origin, destination];
/** What the page has scrolled to, the last one at the end. */
const broughtIntoView = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];

// The form

test("nothing is asked before she presses Compare routes, and the page says what is missing", async () => {
  const { asked, browser, compare, field, main, user } = await openPage();
  expect(main.queryByText(/^Choose where you/)).toBeNull();
  await compare();
  expect(main.getByText(/^Choose where you start\./).textContent).toContain("press on the map");
  expect(main.getByText(/^Choose where you are going\./)).toBeDefined();
  expect(document.activeElement).toBe(field("Start"));
  await user.type(field("Start"), "sad");
  await user.click(await main.findByRole("option"));
  expect(main.queryByText(/^Choose where you start\./)).toBeNull();
  await compare();
  expect(document.activeElement).toBe(field("Destination"));
  expect(asked).toEqual([]);
  expect(browser.asked).not.toHaveBeenCalled();
});

const preset = (main: ReturnType<typeof within>, name: string) => main.getByRole("button", { name });
const isOn = (button: HTMLElement) => button.getAttribute("aria-pressed") === "true";

test("a quick choice sets all four weights, and each one can be changed", async () => {
  const { asked, chooseBoth, compare, main, user } = await openPage();
  expect(isOn(preset(main, "Balanced"))).toBe(true);
  await user.click(preset(main, "Fewer past collisions"));
  await user.click(main.getByText("Set each one yourself"));
  const weight = (name: string) => main.getByRole<HTMLInputElement>("slider", { name });
  expect(weight("Fewer past road collisions").getAttribute("aria-valuetext")).toBe("Matters most");
  expect(weight("Community reports").getAttribute("aria-valuetext")).toBe("Not used");
  fireEvent.change(weight("Community reports"), { target: { value: "2" } });
  for (const name of ["Balanced", "Quickest", "Fewer past collisions", "More infrastructure"]) {
    expect(isOn(preset(main, name))).toBe(false);
  }
  chooseBoth();
  await compare();
  expect(asked[0]!.question).toMatchObject({
    preference: "lower_exposure", // for her list of recent routes
    priorities: { time: 1, collisions: 3, infrastructure: 1, community: 2 },
  });
});

test("the hint for infrastructure says what it is for each way to travel", async () => {
  const { main, user } = await openPage();
  await user.click(main.getByText("Set each one yourself"));
  expect(main.getByText("How much of the way has a walkway on the map.")).toBeDefined();
  await user.click(main.getByRole("radio", { name: "Drive" }));
  expect(main.getByText("How much of the way is near a mapped hospital, clinic, police station or stop.")).toBeDefined();
});

const factor = (key: "time" | "collisions" | "infrastructure" | "community", value: string, points: number, note: string | null = null) => ({
  key, label: `Label of ${key}`, weight: 2, counts: note === null, value, gap: points, points, is_best: points === 0, note,
});
const RANKING: Answer["ranking"] = {
  summary: "You asked for travel time (matters). On that, option A comes first.",
  method: "The method in words. They are not a safety score.",
  is_close: false,
  options: (["A", "B", "C"] as const).map((id, n) => ({
    id, rank: n + 1, points: n / 4, reason: `Reason for ${id}.`,
    factors: [factor("time", `${50 + n} min`, n / 4), factor("community", "0 reports", 0, "Too few verified reports.")],
  })),
};

test("the order comes with its reason, every number and what could not count", async () => {
  const { main, user } = await openWithAnswer({ compare: () => answerOf([A, B, C], { ranking: RANKING }) });
  expect(main.getByText(RANKING!.summary)).toBeDefined();
  expect(card("A").getByText("First for your choices")).toBeDefined();
  expect(card("B").getByText("Number 2 for your choices")).toBeDefined();
  expect(card("C").getByText("Reason for C.")).toBeDefined();
  await user.click(main.getByText("How this order was made"));
  const table = within(main.getByRole("table"));
  expect(table.getByRole("columnheader", { name: "Option B" })).toBeDefined();
  expect(table.getAllByText("51 min")).toHaveLength(1);
  expect(table.getByText("Gap 0.25, 0.25 points")).toBeDefined();
  expect(main.getByText(/not a safety score/)).toBeDefined();
  expect(main.getByText(/Too few verified reports/)).toBeDefined();
  expect(pageText()).not.toMatch(/\b(best|better|safer|safest)\b/i);
});

test("past collisions, directions and the sources are there in words", async () => {
  const collisions = { total: 54, fatal: 1, serious: 20, slight: 33, per_km: 12.9, unusual: 2, groups: [1, 2] };
  const directions = [
    { turn: "start" as const, text: "Start on Boar Lane", distance_m: 120, point: { lat: 53.8, lon: -1.55 } },
    { turn: "left" as const, text: "Turn left onto Vicar Lane", distance_m: 230, point: { lat: 53.8, lon: -1.54 } },
  ];
  const sources = [{ name: "OpenStreetMap", used_for: "Streets", as_of: "2026-12-27", period: null, coverage: "Half is not known." }];
  const { main } = await openWithAnswer({ compare: () => answerOf([{ ...A, collisions, directions }, B], { sources }) });
  expect(card("A").getByText("54").parentElement!.textContent).toBe("54 within 50 m, 21 fatal or serious");
  expect(card("B").getAllByText("Not available").length).toBeGreaterThan(0); // never a zero
  expect(card("A").getByText("Turn left onto Vicar Lane")).toBeDefined();
  expect(card("A").getByText(/K-Means groups 1, 2/)).toBeDefined();
  expect(main.getByText(/as of 27 December 2026/)).toBeDefined();
});

test("Rumi gets the numbers on the screen, without a place, and only while they are there", async () => {
  const { chooseBoth, main, user } = await openWithAnswer({ compare: () => answerOf([A, B, C], { ranking: RANKING }) });
  const facts = routeOnScreen()!;
  expect(facts).toMatchObject({ chosen: "A", mode: "walk", summary: RANKING!.summary });
  expect(facts.options.map(({ id, reason }) => [id, reason])).toEqual([["A", "Reason for A."], ["B", "Reason for B."], ["C", "Reason for C."]]);
  expect(JSON.stringify(facts)).not.toMatch(/53\.|-1\.|Jamrud/);
  await user.click(main.getByRole("radio", { name: "Drive" }));
  expect(routeOnScreen()).toBeNull();
  chooseBoth();
});

test("the panel can be hidden for more map, and an answer shows it again", async () => {
  const { chooseBoth, compare, cards, press } = await openPage();
  const panel = document.getElementById("map-panel")!;
  await press("Hide details");
  expect(panel.className).toContain("lg:hidden");
  await press("Show details");
  expect(panel.className).not.toContain("lg:hidden");
  chooseBoth();
  await compare();
  await cards();
  expect(panel.className).not.toContain("lg:hidden");
});

test("the search gives both ends, with their names", async () => {
  const { asked, cards, compare, field, main, search, user } = await openPage();
  await search("Start", "saddar");
  await search("Destination", "hayat");
  expect(field("Destination").value).toBe("Hayatabad");
  await user.click(main.getByRole("radio", { name: "Drive" }));
  await user.click(main.getByRole("button", { name: "Quickest" }));
  await compare();
  await cards();
  expect(asked.map(({ question }) => question)).toEqual([
    {
      origin: { lat: 53.802, lon: -1.51 },
      destination: { lat: 53.782, lon: -1.61 },
      origin_name: "Saddar",
      destination_name: "Hayatabad",
      mode: "drive",
      preference: "shortest",
      priorities: { time: 3, collisions: 0, infrastructure: 0, community: 0 },
    },
  ]);
});

test("the map gives both ends, and the page says which one the next press sets", async () => {
  const { asked, cards, compare, field, main, map, pressMap } = await openPage();
  const toggle = (name: string) => main.getByRole("button", { name, pressed: true });
  expect(main.getByText("Press on the map to set the start.")).toBeDefined();
  expect(toggle("Start")).toBeDefined();
  pressMap(100);
  expect(field("Start").value).toBe("Point on the map");
  expect(main.getByText("Press on the map to set the destination.")).toBeDefined();
  expect(toggle("Destination")).toBeDefined();
  pressMap(300);
  expect(field("Destination").value).toBe("Point on the map");
  expect(within(map).getByRole("img", { name: "Start: Point on the map" })).toBeDefined();
  expect(within(map).getByRole("img", { name: "Destination: Point on the map" })).toBeDefined();
  await compare();
  await cards();
  const [origin, destination] = points(asked[0]!.question);
  expect(origin!.lon).toBeLessThan(destination!.lon);
  expect(asked[0]!.question.origin_name).toBeNull();
});

test("with both ends set, a stray press on the map changes nothing until she asks for it", async () => {
  const { asked, field, main, press, pressMap } = await openWithAnswer();
  expect(main.queryByRole("button", { name: /^(Start|Destination)$/, pressed: true })).toBeNull();
  pressMap(200, 250);
  expect(main.getAllByRole("article")).toHaveLength(3);

  await press("Destination");
  expect(main.getByText("Press on the map to set the destination.")).toBeDefined();
  pressMap(200, 250);
  expect(main.queryByRole("article")).toBeNull();
  expect(field("Destination").value).toBe("Point on the map");
  await press("Find routes");
  await main.findAllByRole("article");
  expect(asked[1]!.question.origin).toEqual(asked[0]!.question.origin);
  expect(asked[1]!.question.destination).not.toEqual(asked[0]!.question.destination);
});

test("while she moves an end, a press on a route sets the point there and does not open the street", async () => {
  const { main, map, press } = await openWithAnswer();
  expect(map.querySelector(".press-A")).not.toBeNull();
  await press("Start");
  expect(map.querySelector(".press-A")).toBeNull();
  await press("Start"); // she changes her mind
  expect(main.queryByRole("button", { name: "Start", pressed: true })).toBeNull();
  expect(map.querySelector(".press-A")).not.toBeNull();
});

test("her position can be the start or the destination", async () => {
  const { asked, browser, cards, compare, field, main, press, pressMap } = await openPage();
  await press("Use my location as the destination");
  expect(main.getByText(/Your browser may ask/)).toBeDefined();
  act(() => browser.answer(HERE));
  expect(field("Destination").value).toBe("Your position");
  pressMap();
  await compare();
  await cards();
  expect(asked[0]!.question.destination).toEqual(HERE);
  expect(asked[0]!.question.destination_name).toBeNull();
});

test("while the browser looks for her start, the next press on the map sets the destination", async () => {
  const { browser, field, press, pressMap } = await openPage();
  await press("Use my location as the start");
  pressMap();
  expect(field("Destination").value).toBe("Point on the map");
  act(() => browser.answer(HERE));
  expect(field("Start").value).toBe("Your position");
});

test("a start that she chooses while the browser is still asking is not replaced later", async () => {
  const { browser, field, press, search } = await openPage();
  await press("Use my location as the start");
  await search("Start", "saddar");
  act(() => browser.answer(HERE));
  expect(field("Start").value).toBe("Saddar");
});

test.each([
  ["denied", 1, /does not share your position/],
  ["unavailable", 2, /could not be found/],
] as const)("%s: the page explains it, says what else works and keeps the form", async (_, code, explanation) => {
  const { browser, field, main, press, search } = await openPage();
  await search("Destination", "hayat");
  await press("Use my location as the start");
  act(() => browser.fail(code));
  const text = main.getByText(explanation).textContent;
  expect(text).toMatch(/search for a place or press on the map/i);
  expect(field("Destination").value).toBe("Hayatabad");
});

test("asking for her position again keeps the earlier one, under that name, until the new one is there", async () => {
  const { browser, field, press } = await openPage();
  await press("Use my location as the start");
  act(() => browser.answer(HERE));
  await press("Use my location as the start");
  expect(field("Start").value).toBe("Your earlier position");
  act(() => browser.fail(2));
  expect(field("Start").value).toBe("Your earlier position");
});

test("after 10 minutes it is her earlier position with its time, at both ends, and nothing is asked or compared", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-14T09:21:30Z"), toFake: ["Date"] }); // 09:21 in Leeds
  onTestFinished(() => void vi.useRealTimers());
  const { asked, browser, cards, compare, field, main, map, press } = await openPage();
  await press("Use my location as the start");
  act(() => browser.answer(HERE, 4000));
  vi.setSystemTime(Date.parse("2026-12-14T09:29:30Z"));
  await press("Use my location as the destination");
  act(() => browser.answer({ lat: 53.82, lon: -1.50 }));
  await compare();
  await cards();
  vi.setSystemTime(Date.parse("2026-12-14T09:32:00Z"));
  await comeBackToTheTab();
  expect(field("Start").value).toBe("Your earlier position from 09:21, known to about 4 km");
  expect(field("Destination").value).toBe("Your position");

  vi.setSystemTime(Date.parse("2026-12-15T09:00:00Z"));
  await comeBackToTheTab();
  expect(field("Start").value).toBe("Your earlier position from 09:21 yesterday, known to about 4 km");
  expect(field("Destination").value).toBe("Your earlier position from 09:29 yesterday");
  expect(within(map).getByRole("img", { name: /^Destination: Your earlier position from 09:29/ })).toBeDefined();
  expect(main.getByText(/^Your position was found at 09:29 yesterday/).textContent).toContain("“Use my location”");
  expect(browser.asked).toHaveBeenCalledTimes(2);
  expect(asked).toHaveLength(1);
  expect(await cards()).toHaveLength(3); // the routes are still those between the two places
  expect(main.queryByText(/Your choices changed/)).toBeNull();
});

test("her position moves to the other end when that is what she asks for", async () => {
  const { browser, field, press } = await openPage();
  await press("Use my location as the start");
  act(() => browser.answer(HERE));
  await press("Use my location as the destination");
  act(() => browser.answer({ lat: 53.82, lon: -1.50 }));
  expect([field("Start").value, field("Destination").value]).toEqual(["Your earlier position", "Your position"]);
});

test("a rough position says how rough it is: in the field, on the map, after she moves on, and beside the routes", async () => {
  const { browser, cards, compare, field, main, map, press, pressMap } = await openPage();
  await press("Use my location as the start");
  act(() => browser.answer(HERE, 4000));
  expect(field("Start").value).toBe("Your position, known to about 4 km");
  expect(within(map).getByRole("img", { name: "Start: Your position, known to about 4 km" })).toBeDefined();

  // The message of the browser now belongs to the destination. What is known about the start stays with the start.
  await press("Use my location as the destination");
  act(() => browser.answer({ lat: 53.82, lon: -1.50 }));
  expect(field("Start").value).toBe("Your earlier position, known to about 4 km");
  expect(field("Destination").value).toBe("Your position");
  await compare();
  await cards();
  const told = () => main.getAllByText(/^SheRoute knows your/).map(({ textContent }) => textContent);
  expect(told()).toEqual([
    "SheRoute knows your start only to about 4 km. These routes can begin that far from the real place.",
  ]);

  await press("Swap start and destination");
  await compare();
  await cards();
  expect(told()).toEqual([
    "SheRoute knows your destination only to about 4 km. These routes can end that far from the real place.",
  ]);

  await press("Destination");
  pressMap();
  await compare();
  await cards();
  expect(main.queryByText(/^SheRoute knows your/)).toBeNull();
});

test("a position outside Leeds is not taken: the page says so and keeps the form", async () => {
  const { asked, browser, compare, field, main, press, search } = await openPage();
  await search("Destination", "hayat");
  await press("Use my location as the start");
  act(() => browser.answer({ lat: 33.6844, lon: 73.0479 }));
  const text = main.getByText(/You seem to be outside Leeds/).textContent;
  expect(text).toMatch(/search for a place or press on the map/i);
  expect([field("Start").value, field("Destination").value]).toEqual(["", "Hayatabad"]);
  await compare();
  expect(asked).toEqual([]);
});

test("start and destination can be swapped, also when one is her position", async () => {
  const { asked, browser, cards, compare, field, press, search } = await openPage();
  await press("Use my location as the start");
  act(() => browser.answer(HERE));
  await search("Destination", "hayat");
  await press("Swap start and destination");
  expect([field("Start").value, field("Destination").value]).toEqual(["Hayatabad", "Your position"]);
  await compare();
  await cards();
  expect(points(asked[0]!.question)).toEqual([{ lat: 53.782, lon: -1.61 }, HERE]);
});

test("a swap while the browser is asking takes the answer along", async () => {
  const { browser, field, press } = await openPage();
  await press("Use my location as the start");
  await press("Swap start and destination");
  act(() => browser.answer(HERE));
  expect([field("Start").value, field("Destination").value]).toEqual(["", "Your position"]);
});

test("when she edits the name of a chosen place, the place is no longer chosen", async () => {
  const { asked, compare, field, main, map, pressMap, search, user } = await openPage();
  await search("Start", "saddar");
  pressMap();
  await user.type(field("Start"), "x");
  expect(within(map).queryByRole("img", { name: /^Start/ })).toBeNull();
  await compare();
  expect(main.getByText(/^Choose where you start\./)).toBeDefined();
  expect(asked).toEqual([]);
});

// The answer

test("three options show their numbers, their differences and what is not known", async () => {
  const { main } = await openWithAnswer();
  expect(main.getByText("3 routes found.")).toBeDefined();

  expect(card("A").getByText("7.1 km")).toBeDefined();
  expect(card("A").getByText("about 1 h 34 min on foot")).toBeDefined();
  expect(card("A").getByText("Matches what you asked for: Balanced")).toBeDefined();
  expect(card("A").getByText("Difference of A.")).toBeDefined();
  expect(card("A").getByText("Limit of A.")).toBeDefined();
  expect(card("A").getByText("This match says nothing about safety.")).toBeDefined();
  // An indicator without enough data says so, and still tells what is known.
  const walkways = card("A").getByText("3% of this route has a mapped walkway. For 97% the map does not say.");
  expect(walkways.parentElement!.textContent).toContain("Not available");
  for (const text of [/^No local reports here/, /^The map does not say if there is street lighting/, /^The map has walkway details for 3%/]) {
    expect(card("A").getByText(text)).toBeDefined();
  }

  expect(card("B").getByText("Matches another choice: Quickest")).toBeDefined();
  expect(card("B").queryByText(/what you asked for/)).toBeNull();
  // C matches nothing. It may be worse in every number, so nothing recommends it.
  expect(card("C").getByText("Another way to compare with")).toBeDefined();
  expect(card("C").queryByText(/^Matches/)).toBeNull();
});

const isBefore = (one: Node, two: Node) =>
  !!(one.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING);
const disclaimers = () => screen.getAllByText(DISCLAIMER).filter((it) => !isInaccessible(it));

test.each(["phone", "wide"] as const)("%s: the disclaimer is above the cards, one time", async (width) => {
  await openWithAnswer({}, width === "phone" ? { width } : undefined);
  const [above, ...more] = disclaimers();
  expect(isBefore(above!, screen.getAllByRole("article")[0]!)).toBe(true);
  expect(more).toEqual([]);
});

test("the page explains no word that it does not use", async () => {
  const line = 'The preference you chose, "infrastructure", is not available here, so this is the "balanced" route. Recommended says nothing about safety.';
  const page = await openWithAnswer();
  expect(pageText()).not.toMatch(/recommended/i);
  expect(card("A").getByText("Limit of A.")).toBeDefined();
  page.unmount();

  await openWithAnswer({ compare: () => answerOf([option("A", { matched_preferences: ["balanced"], limitations: [line] }), B]) });
  expect(pageText()).not.toMatch(/recommended/i);
  expect(card("A").queryByText("What to know about this route")).toBeNull();
});

test("no text and no colour makes a route look safe, or better than it is", async () => {
  await openWithAnswer();
  expect(pageText()).not.toMatch(/\b(best|better|safe|safer|safest|recommended for you)\b/i);
  for (const article of screen.getAllByRole("article")) {
    expect(article.outerHTML).not.toMatch(/mint|amber|-red\b/);
  }
});

test("a limit that all routes share is written once, beside the disclaimer", async () => {
  const { main } = await openWithAnswer();
  expect(main.getAllByText(SHARED_LIMIT)).toHaveLength(1);
  expect(card("A").queryByText(SHARED_LIMIT)).toBeNull();
});

test("one option makes no claim about others", async () => {
  const last = "We found no other route that is different enough and not much longer.";
  const { main } = await openWithAnswer({
    compare: () => answerOf([{ ...A, matched_preferences: ["shortest", "infrastructure", "balanced"], why: [], limitations: [SHARED_LIMIT, last] }]),
  });
  expect(main.getByText("1 route found.")).toBeDefined();
  expect(card("A").getByText(last)).toBeDefined();
  expect(card("A").getByText(SHARED_LIMIT)).toBeDefined();
  expect(card("A").getByText("Matches what you asked for: Balanced")).toBeDefined();
  expect(pageText()).not.toMatch(/differs|the others|clear difference|another choice|share a street/i);
});

test.each([
  ["Walk", "We found no clear difference in length, mapped walkways or mapped places between this route and the others."],
  ["Drive", "We found no clear difference in length or mapped places between this route and the others."],
])("%s: without a known difference the page says so, and never that the routes are the same", async (mode, words) => {
  const { chooseBoth, cards, compare, main, user } = await openPage();
  await user.click(main.getByRole("radio", { name: mode }));
  chooseBoth();
  await compare();
  await cards();
  expect(card("C").getByText(new RegExp(`^${words}`)).textContent).toContain("That does not mean that the routes are the same.");
  expect(card("A").queryByText(/no clear difference/)).toBeNull();
});

test("with two routes, the page does not speak of several others", async () => {
  await openWithAnswer({ compare: () => answerOf([option("A", { why: [] }), option("B", { why: [] })]) });
  expect(card("A").getByText(/between this route and the other one\./)).toBeDefined();
  expect(pageText()).not.toMatch(/the others/);
});

test("when her choice is not available here, the page says why and does not call the other route a match", async () => {
  const reason = "The route with more mapped walkways is more than 1.5 times longer.";
  const { cards, chooseBoth, compare, main, user } = await openPage({
    compare: () =>
      answerOf([A, B], {
        unavailable_preferences: [
          { preference: "lower_exposure", reason: NO_EXPOSURE },
          { preference: "infrastructure", reason },
        ],
      }),
  });
  await user.click(main.getByRole("button", { name: "More infrastructure" }));
  chooseBoth();
  await compare();
  await cards();
  expect(main.getByText(new RegExp(reason)).textContent).toContain("“More infrastructure” is not available for this trip.");
  expect(main.queryByText(/what you asked for/)).toBeNull();
  expect(card("A").getByText("Matches another choice: Balanced")).toBeDefined();
});

test("Why am I seeing this? tells what is shown, why, and how complete the data is", async () => {
  const { user } = await openWithAnswer();
  await user.click(card("C").getByRole("button", { name: "Why am I seeing this? Option C" }));
  const dialog = screen.getByRole("dialog", { name: "Option C" });
  expect(dialog.textContent).toContain("matches none of your choices");
  expect(dialog.textContent).toContain("Reason for pedestrian.");
  expect(dialog.textContent).toContain("Volunteers make this map.");
  expect(dialog.textContent).toContain("25 December 2026");
});

test.each(["Balanced", "Quickest", "Fewer past collisions", "More infrastructure"])(
  "the longer answer for %s says what the search looks for, and never that the route has it",
  async (preference) => {
    // The only route: no mapped walkway, and no place close by.
    const { cards, chooseBoth, compare, main, user } = await openPage({
      compare: (question) => answerOf([option("A", { matched_preferences: [question.preference], why: [] })]),
    });
    await user.click(main.getByRole("button", { name: preference }));
    for (const mode of ["Walk", "Drive"]) {
      await user.click(main.getByRole("radio", { name: mode }));
      if (mode === "Walk") chooseBoth();
      await compare();
      await cards();
      await user.click(card("A").getByRole("button", { name: "Why am I seeing this? Option A" }));
      const dialog = screen.getByRole("dialog", { name: "Option A" });
      expect(dialog.textContent).toContain(`You asked for “${preference}”. The search looks for `);
      expect(dialog.textContent).toContain("The numbers on the card say what this route has.");
      expect(dialog.textContent).not.toMatch(/\bbelow\b|route matches|has more|the others/);
      if (mode === "Drive") expect(dialog.textContent).not.toMatch(/The search looks for [^.]*walkway/);
      await user.click(within(dialog).getByRole("button", { name: "Close" }));
    }
  },
);

test("after the answer, the focus goes to the routes, unless she is somewhere else by then", async () => {
  const waiting: ((answer: Answer) => void)[] = [];
  const { chooseBoth, compare, field, main, user } = await openPage({
    compare: () => new Promise<Answer>((resolve) => void waiting.push(resolve)),
  });
  chooseBoth();
  await compare();
  await act(async () => waiting[0]!(answerOf([A])));
  expect(document.activeElement).toBe(await main.findByRole("heading", { name: "Routes" }));

  await user.click(main.getByRole("button", { name: "Quickest" }));
  await compare();
  await user.click(field("Start"));
  await act(async () => waiting[1]!(answerOf([A])));
  await main.findByRole("heading", { name: "Routes" });
  expect(document.activeElement).toBe(field("Start"));
});

// Old answers

test("while a comparison runs, the page says so, one press counts, and the form stays open", async () => {
  const { asked, chooseBoth, compare, main } = await openPage({ compare: () => new Promise<Answer>(() => {}) });
  chooseBoth();
  await compare();
  expect(main.getByText(/^Comparing routes\. This can take several seconds\./)).toBeDefined();
  expect(main.getByRole("button", { name: "Find routes" }).getAttribute("aria-busy")).toBe("true");
  await compare();
  expect(asked).toHaveLength(1);
  expect(main.getByRole<HTMLInputElement>("radio", { name: "Drive" }).disabled).toBe(false);
});

type Page = Awaited<ReturnType<typeof openPage>>;
const CHANGES: [string, (page: Page) => unknown][] = [
  ["the way of travel", ({ main, user }) => user.click(main.getByRole("radio", { name: "Drive" }))],
  ["the preference", ({ main, user }) => user.click(main.getByRole("button", { name: "Quickest" }))],
  ["the text of the start", ({ field, user }) => user.type(field("Start"), "x")],
  ["the order of the ends", ({ press }) => press("Swap start and destination")],
  ["a point on the map", async ({ press, pressMap }) => (await press("Start"), pressMap(150, 60))],
  [
    "her position",
    async ({ browser, press }) => (await press("Use my location as the start"), act(() => browser.answer(HERE))),
  ],
];

test.each(CHANGES)("a change of %s takes the old routes away", async (_, change) => {
  const page = await openWithAnswer();
  await change(page);
  expect(page.main.queryByRole("article")).toBeNull();
  expect(page.main.queryByText(DISCLAIMER)).toBeNull();
  expect(page.map.querySelector("[class*='route-']")).toBeNull();
  expect(page.main.queryByText("3 routes found.")).toBeNull();
  expect(page.main.getByText(/^Your choices changed/)).toBeDefined();
  expect(page.asked).toHaveLength(1); // a new comparison starts only when she asks for it
});

test.each(CHANGES)("a late answer to the question before a change of %s is never shown", async (_, change) => {
  let answer!: (answer: Answer) => void;
  const page = await openPage({ compare: () => new Promise<Answer>((resolve) => (answer = resolve)) });
  page.chooseBoth();
  await page.compare();
  await change(page);
  expect(page.asked[0]!.signal.aborted).toBe(true);
  await act(async () => answer(answerOf([A, B, C])));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(page.main.queryByRole("article")).toBeNull();
  expect(page.main.getByRole("button", { name: "Find routes" }).getAttribute("aria-busy")).not.toBe("true");
});

test("an old answer does not come back when she changes her choice and changes it back", async () => {
  const { asked, main, user } = await openWithAnswer();
  await user.click(main.getByRole("button", { name: "Quickest" }));
  await user.click(main.getByRole("button", { name: "Balanced" }));
  expect(main.queryByRole("article")).toBeNull();
  expect(asked).toHaveLength(1);
});

test("leaving the page stops the comparison", async () => {
  const { asked, chooseBoth, compare, router } = await openPage({ compare: () => new Promise<Answer>(() => {}) });
  chooseBoth();
  await compare();
  await act(() => router.navigate("/app/help"));
  await waitFor(() => expect(asked[0]!.signal.aborted).toBe(true));
});

// Errors

const OFFLINE = "We could not reach SheRoute. Check your internet connection and try again.";
const ERRORS: [string, number, string, boolean][] = [
  ["outside_area", 422, "SheRoute covers Leeds only, and your destination is outside it. Please choose a place inside the city.", false],
  ["no_road_nearby", 422, "Our map has no road within 500 m of your starting point. Please choose a point closer to a road.", false],
  ["same_place", 422, "Your starting point and your destination are at the same place on the road.", false],
  ["no_route", 422, "Our map shows no way between these two places. Please try a place close by.", false],
  ["rate_limited", 429, "You compared many routes in a short time. Please wait a minute and try again.", false],
  ["too_busy", 503, "Many people are comparing routes right now. Please try again in a few seconds.", true],
  ["server_error", 500, "Something went wrong on our side. Please try again.", true],
  ["offline", 0, OFFLINE, true],
];

test.each(ERRORS)("%s: its message is there and the form keeps every value", async (code, status, message, canRetry) => {
  let works = false;
  const page = await openPage({
    compare: () => {
      if (works) return answerOf([A]);
      if (code === "offline") throw new TypeError("Failed to fetch");
      return refuse(status, code, message);
    },
  });
  const { asked, cards, compare, field, main, press, pressMap, search, user } = page;
  await search("Start", "saddar");
  pressMap(100);
  await user.click(main.getByRole("radio", { name: "Drive" }));
  await user.click(main.getByRole("button", { name: "More infrastructure" }));
  await compare();
  expect((await main.findByRole("alert")).textContent).toContain(message);
  expect([field("Start").value, field("Destination").value]).toEqual(["Saddar", "Point on the map"]);
  expect(main.getByRole<HTMLInputElement>("radio", { name: "Drive" }).checked).toBe(true);
  expect(isOn(preset(main, "More infrastructure"))).toBe(true);
  expect(main.queryByRole("article")).toBeNull();

  // Never by itself: only when she asks for it.
  fireEvent(window, new Event("online"));
  fireEvent(window, new Event("focus"));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(asked).toHaveLength(1);
  works = true;
  if (canRetry) await press("Try again");
  else {
    expect(main.queryByRole("button", { name: "Try again" })).toBeNull();
    await compare();
  }
  expect(await cards()).toHaveLength(1);
  expect(main.queryByRole("alert")).toBeNull();
  expect(asked[1]!.question).toEqual(asked[0]!.question);
});

test("an answer that never comes ends with a message that does not blame her connection, and she can try again", async () => {
  let works = false;
  const page = await openPage({
    // As the browser does: the request ends when the page stops it, and not before.
    compare: () =>
      works
        ? answerOf([A])
        : new Promise<Answer>((_, reject) => {
            const { signal } = page.asked.at(-1)!;
            signal.addEventListener("abort", () => reject(signal.reason as Error));
          }),
  });
  page.chooseBoth();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  fireEvent.click(page.main.getByRole("button", { name: "Find routes" }));
  await act(() => vi.advanceTimersByTimeAsync(40_000)); // a busy server can take this long
  expect(page.main.getByText(/^Comparing routes/)).toBeDefined();
  expect(page.main.queryByRole("alert")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(page.main.queryByText(/^Comparing routes/)).toBeNull();
  expect(page.main.getByRole("alert").textContent).toContain("SheRoute did not answer in time. Please try again.");
  expect(page.main.getByRole("alert").textContent).not.toContain("internet");
  vi.useRealTimers();

  works = true;
  await page.press("Try again");
  expect(await page.cards()).toHaveLength(1);
});

test("an error comes into view while she waits for it, and does not pull her away from something else", async () => {
  const waiting: (() => void)[] = [];
  const { chooseBoth, compare, field, main, user } = await openPage({
    compare: () => new Promise<Response>((resolve) => void waiting.push(() => resolve(refuse(422, "no_route", "No way.")))),
  });
  chooseBoth();
  await compare();
  await act(async () => waiting[0]!());
  expect(broughtIntoView().at(-1)!.contains(await main.findByRole("alert"))).toBe(true);

  await user.click(main.getByRole("button", { name: "Quickest" }));
  await compare();
  await user.click(field("Start"));
  const before = broughtIntoView().length;
  await act(async () => waiting[1]!());
  await main.findByRole("alert");
  expect(broughtIntoView()).toHaveLength(before);
});

const OUTSIDE = (end: string) => `SheRoute covers Leeds only, and ${end} is outside it. Please choose a place inside the city.`;
const NO_ROAD = (end: string) => `Our map has no road within 500 m of ${end}. Please choose a point closer to a road.`;
test.each([
  ["outside_area", OUTSIDE("your starting point"), ["Start"]],
  ["outside_area", OUTSIDE("your destination"), ["Destination"]],
  ["outside_area", "The position is not inside Leeds.", []],
  ["no_road_nearby", NO_ROAD("your starting point"), ["Start"]],
  ["no_road_nearby", NO_ROAD("your destination"), ["Destination"]],
  ["same_place", "Your starting point and your destination are at the same place on the road.", []],
])("%s, “%s”: the page marks the field that is meant", async (code, message, marked) => {
  const { chooseBoth, compare, field, main, press } = await openPage({ compare: () => refuse(422, code, message) });
  chooseBoth();
  await compare();
  await main.findByRole("alert");
  const ends = ["Start", "Destination"] as const;
  const isMarked = (end: (typeof ends)[number]) => field(end).getAttribute("aria-invalid") === "true";
  expect(ends.filter(isMarked)).toEqual(marked);
  for (const end of ends.filter(isMarked)) {
    expect(document.getElementById(field(end).getAttribute("aria-describedby")!)!.textContent).toBe(message);
  }
  await press("Swap start and destination");
  expect(ends.filter(isMarked)).toEqual([]);
});

test("an error goes away when she changes what it is about", async () => {
  const { chooseBoth, compare, main, press } = await openPage({ compare: () => refuse(422, "no_route", "No way.") });
  chooseBoth();
  await compare();
  await main.findByRole("alert");
  await press("Swap start and destination");
  expect(main.queryByRole("alert")).toBeNull();
});

// The map and the streets

test("the route she asked for is marked first, and a card marks its own route", async () => {
  const { map, user } = await openWithAnswer();
  const onMap = (id: string) => within(map).getByRole("button", { name: `Option ${id}` }).getAttribute("aria-pressed");
  const onCard = (id: string) => card(id).getByRole("button", { name: `Show option ${id} on the map` });
  expect(["A", "B", "C"].map(onMap)).toEqual(["true", "false", "false"]);
  await user.click(onCard("C"));
  expect(["A", "B", "C"].map(onMap)).toEqual(["false", "false", "true"]);
  expect(["A", "B", "C"].map((id) => onCard(id).getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
  await user.click(within(map).getByRole("button", { name: "Option B" }));
  expect(onCard("B").getAttribute("aria-pressed")).toBe("true");
});

test("“Show on the map” and “See this street on the map” bring the map itself into view", async () => {
  const { map, press, user } = await openWithAnswer({}, { width: "phone" });
  await press("Show option B on the map");
  expect(broughtIntoView().at(-1)).toBe(map);
  await user.click(card("A").getByText("Streets on this route (3)"));
  await user.click(card("A").getAllByRole("radio")[1]!);
  const before = broughtIntoView().length;
  await press("See this street on the map");
  expect(broughtIntoView().slice(before)).toEqual([map]);
});

test.each([
  ["phone", "start"], // the map can be higher than the room above the bar, and "nearest" then shows its lower edge
  ["wide", "nearest"], // the map is beside the cards already
] as const)("on a %s screen, “Show on the map” goes to the %s edge of the map", async (width, block) => {
  const { map, press } = await openWithAnswer({}, { width });
  await press("Show option B on the map");
  expect(broughtIntoView().at(-1)).toBe(map);
  expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block });
});

test("the page says in words which line is which route", async () => {
  const { main } = await openWithAnswer();
  const legend = within(main.getByRole("list", { name: "Lines on the map" }));
  expect(legend.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Option A, solid line",
    "Option B, dashed line",
    "Option C, dotted line",
  ]);
  expect(main.getByText(/^Where routes share a street/)).toBeDefined();
});

test("a press on a street shows its name, its walkway and its lighting", async () => {
  const { field, main, map } = await openWithAnswer();
  const street = () => main.getByText("Marked on the map").parentElement!.textContent;
  const press = (index: number) => fireEvent.click(map.querySelectorAll(".press-A")[index]!, { clientX: 200, clientY: 150 });
  const before = field("Start").value;

  press(0);
  expect(street()).toMatch(/Jamrud Road.*Option A.*320 m/);
  expect(street()).toMatch(/Walkway: Mapped.*Street lighting: Mapped as lit/);
  press(1);
  expect(street()).toMatch(/شارع پشاور.*1\.2 km/);
  expect(street()).toMatch(/Walkway: Mapped as having none.*Street lighting: Mapped as unlit/);
  press(2);
  expect(street()).toMatch(/Residential street without a name on the map/);
  expect(street()).toMatch(/Walkway: Not mapped.*Street lighting: Not mapped/);
  expect(field("Start").value).toBe(before);
  expect(main.getAllByRole("article")).toHaveLength(3);
});

test("every street is in the list too, in one group for the Tab key, and choosing one marks it on the map", async () => {
  const { map, main, user } = await openWithAnswer();
  await user.click(card("A").getByText("Streets on this route (3)"));
  const group = within(card("A").getByRole("radiogroup", { name: "Streets of option A, from start to destination" }));
  const streets = group.getAllByRole<HTMLInputElement>("radio");
  expect(streets).toHaveLength(3);
  expect(new Set(streets.map(({ name }) => name)).size).toBe(1);
  expect(streets[1]!.closest("label")!.textContent).toMatch(/شارع پشاور.*1\.2 km.*Mapped as having none.*Mapped as unlit/);
  await user.click(streets[1]!);
  expect(map.querySelectorAll(".street-mark")).toHaveLength(1);
  expect(main.getByText("Marked on the map").parentElement!.textContent).toContain("شارع پشاور");
  await user.click(card("B").getByText("Streets on this route (1)"));
  await user.click(card("B").getByRole("radio"));
  expect(streets[1]!.checked).toBe(false);
  expect(within(map).getByRole("button", { name: "Option B", pressed: true })).toBeDefined();
});

test("with large text, a street that she chooses in the list is beside the larger zoom buttons", async () => {
  const move = vi.spyOn(LeafletMap.prototype, "panInside");
  largeText();
  const { user } = await openWithAnswer();
  await user.click(card("A").getByText("Streets on this route (3)"));
  await user.click(card("A").getAllByRole("radio")[1]!);
  expect(move.mock.lastCall![1]).toEqual(roomForSign());
});

test("the places by the route are listed, and are on the map when she asks for them", async () => {
  const { main, map, user } = await openWithAnswer();
  await user.click(card("A").getByText("Places on the map near this route (1)"));
  expect(card("A").getByText("Tehkal Police Station").closest("li")!.textContent).toMatch(/Police, 40 m from the route/);
  expect(card("A").getByText(/^A listed place is not a confirmed refuge\./)).toBeDefined();
  expect(within(map).queryByRole("button", { name: /Tehkal/ })).toBeNull();
  await user.click(main.getByRole("checkbox", { name: "Show the places near option A" }));
  expect(within(map).getByRole("button", { name: "Tehkal Police Station, Police" })).toBeDefined();
  expect(card("B").queryByText(/^Places on the map near/)).toBeNull();
});

test("the signs of places lie under the letters of the routes", async () => {
  const { main, map, user } = await openWithAnswer();
  await user.click(main.getByRole("checkbox", { name: "Show the places near option A" }));
  const layer = (name: string) => within(map).getByRole("button", { name }).closest<HTMLElement>(".leaflet-pane")!;
  const place = layer("Tehkal Police Station, Police");
  expect(place).not.toBe(layer("Option B"));
  expect(Number(place.style.zIndex)).toBeLessThan(600); // the letters are in the layer for markers, which has 600
  expect(Number(place.style.zIndex)).toBeGreaterThan(400); // and the lines in the one with 400
});

// What leaves the page

test("beside the button that takes her away, the page says that the results are not kept", async () => {
  const { main } = await openWithAnswer();
  const words = main.getByText(/^These results go away when you leave this page, even if route history is on\.$/);
  expect(isBefore(card("C").getByRole("heading", { name: "Option C" }), words)).toBe(true);
  expect(isBefore(words, main.getByRole("button", { name: "Start a check-in for this trip" }))).toBe(true);
});

test("her start, her destination and her choices are not in the address, the history, the storage or a query", async () => {
  const kept = vi.spyOn(QueryCache.prototype, "build");
  const sent = vi.spyOn(MutationCache.prototype, "build");
  const page = await openPage({}, { browserHistory: true });
  const entries = window.history.length;
  await page.press("Use my location as the start");
  act(() => page.browser.answer(HERE));
  await page.search("Destination", "hayat");
  await page.compare();
  await page.cards();
  expect(page.asked).toHaveLength(1);

  const secrets = /34\.0123|Hayatabad|balanced|recommended_id/;
  expect(window.history.length).toBe(entries);
  expect(window.location.href).toMatch(/\/app\/route$/);
  expect(JSON.stringify([window.history.state, page.router.state.location.state])).not.toMatch(secrets);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])).not.toMatch(secrets);
  // The search for a place forgets its own results, and the page around this one asks for an open trip. Nothing else
  // may go through TanStack Query.
  const keys = new Set(kept.mock.calls.map(([, { queryKey }]) => queryKey![0]));
  expect([...keys].sort()).toEqual(["me", "places", "trips"]);
  expect(sent).not.toHaveBeenCalled();
});

test.each([
  ["a place", (page: Page) => page.search("Destination", "hayat"), { name: "Hayatabad", lat: 53.782, lon: -1.61 }],
  [
    "her position",
    async (page: Page) => (await page.press("Use my location as the destination"), act(() => page.browser.answer(HERE))),
    { name: "Point on the map", ...HERE },
  ],
  [
    "a rough position",
    async (page: Page) => (
      await page.press("Use my location as the destination"), act(() => page.browser.answer(HERE, 4000))
    ),
    { name: "Point on the map, known to about 4 km", ...HERE },
  ],
])("a check-in gets the destination and nothing else: %s", async (_, choose, destination) => {
  const page = await openPage();
  page.pressMap();
  await choose(page);
  expect(page.main.queryByRole("button", { name: "Start a check-in for this trip" })).toBeNull();
  await page.compare();
  await page.cards();
  const handedOver: unknown[] = [];
  page.router.subscribe(({ location: { pathname, search, state } }) => {
    if (pathname === "/app/check-in") handedOver.push({ search, state });
  });
  await page.press("Start a check-in for this trip");
  expect(await screen.findByText(destination.name)).toBeDefined();
  expect(handedOver[0]).toEqual({ search: "", state: { destination } });
  // Safety Check-in takes the destination out of the history as soon as it has it.
  await waitFor(() => expect(handedOver.at(-1)).toEqual({ search: "", state: null }));
});

// Whose list of recent routes the comparison gets into

const comparison = ({ fetchMock }: ReturnType<typeof stubApi>) => {
  const init = fetchMock.mock.calls.find(([url]) => url === "/api/routes/compare")![1]!;
  return { credentials: init.credentials, account: new Headers(init.headers).get("X-SheRoute-Account") };
};

test("a comparison that the server keeps for her says that it is hers", async () => {
  const page = await openPage({ me: "signed-in", account: { ...ACCOUNT, route_history: true } });
  await screen.findAllByRole("link", { name: `Signed in as ${ACCOUNT.display_name}` });
  page.chooseBoth();
  await page.compare();
  await page.cards();
  expect(comparison(page)).toEqual({ credentials: "same-origin", account: ACCOUNT.id });
});

test.each([
  ["a guest", "guest"],
  ["someone whose routes are not kept", "signed-in"],
] as const)("a comparison of %s goes without a sign of who is signed in, so it gets into nobody's list", async (_, me) => {
  const page = await openPage({ me });
  await screen.findAllByRole("link", { name: me === "guest" ? "Sign in" : `Signed in as ${ACCOUNT.display_name}` });
  page.chooseBoth();
  await page.compare();
  await page.cards();
  expect(comparison(page)).toEqual({ credentials: "omit", account: null });
});

test("a comparison on the page of another account says so in plain words and is not sent again by itself", async () => {
  const page = await openPage({
    me: "signed-in",
    account: { ...ACCOUNT, route_history: true },
    compare: () => refuse(409, "account_changed", ANOTHER_ACCOUNT),
  });
  await screen.findAllByRole("link", { name: `Signed in as ${ACCOUNT.display_name}` });
  const checks = () => page.fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  page.chooseBoth();
  await page.compare();
  expect((await page.main.findByRole("alert")).textContent).toContain(ANOTHER_ACCOUNT);
  await waitFor(() => expect(checks()).toBeGreaterThan(before));
  expect(page.main.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(page.asked).toHaveLength(1);
});

test("the end of the session leaves the form and the routes as they were", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { fetchMock, field, main, map, setMe } = await openWithAnswer({ me: "signed-in" });
  // Another request finds that the session is over. Later, the check who is signed in fails.
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
  setMe("offline");
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 120_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1));
  expect(field("Start").value).toBe("Point on the map");
  expect(main.getAllByRole("article")).toHaveLength(3);
  expect(main.getByRole("region", { name: "Map of your routes" })).toBe(map);
});
