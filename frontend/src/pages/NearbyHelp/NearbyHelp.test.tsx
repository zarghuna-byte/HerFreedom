import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { ACCOUNT, renderApp, stubGeolocation, stubMe } from "../../test-utils";

type Facility = components["schemas"]["FacilityOut"];

const facility = (id: string, values: Partial<Facility>): Facility => ({
  id,
  type: "hospital",
  name: null,
  name_en: null,
  name_ur: null,
  lat: 34.0,
  lon: 71.5,
  phone: null,
  opening_hours: null,
  osm_url: `https://www.openstreetmap.org/${id.replace("-", "/")}`,
  label: values.name ?? "Hospital (no name on the map)",
  distance_m: 450,
  directions_url: "https://www.openstreetmap.org/directions?to=34.0%2C71.5",
  evidence: {
    source: "OpenStreetMap",
    collected_on: "2026-11-30",
    coverage: null,
    level: "none",
    note: "We have not checked this place ourselves.",
  },
  ...values,
});

const POLICE = facility("node-1", {
  type: "police",
  name: "Tehkal Police Station",
  name_ur: "تھانہ تہکال",
  phone: "091 5278269",
  opening_hours: "24/7",
  lat: 34.004,
});
const UNNAMED = facility("way-2", { distance_m: 1234, lat: 34.006 });
const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "Saddar",
  name_en: null,
  name_ur: null,
  lat: 34.002,
  lon: 71.54,
  near_area: "Cantonment",
  near_place: null,
};
const HERE = { lat: 34.0, lon: 71.5 };

const signInRequired = () =>
  Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 });

type Reply = unknown[] | Response | Promise<unknown[] | Response>;

/** Answers the page. `nearby` gets the query of the request for facilities. */
function stubApi({
  nearby = () => [POLICE, UNNAMED],
  me = "guest",
}: { nearby?: (query: URLSearchParams) => Reply; me?: "guest" | "signed-in" } = {}) {
  let who: typeof me | "offline" = me;
  const asked: URLSearchParams[] = [];
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input), "http://test");
    if (url.pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      if (who === "signed-in") return Response.json(ACCOUNT);
      return signInRequired();
    }
    let reply: Reply = signInRequired();
    if (url.pathname === "/api/places/search") reply = [SADDAR];
    if (url.pathname === "/api/facilities/nearby") {
      asked.push(url.searchParams);
      reply = nearby(url.searchParams);
    }
    const answer = await reply;
    return answer instanceof Response ? answer : Response.json(answer);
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

/** A sentence that has other elements in it, such as the name of a place. */
const lineIs = (words: RegExp) => (_: string, element: Element | null) =>
  element?.tagName === "P" && words.test(element.textContent);
const line = (words: RegExp) => screen.getByText(lineIs(words));
const queryLine = (words: RegExp) => screen.queryByText(lineIs(words));
const findLine = (words: RegExp) => screen.findByText(lineIs(words));

async function openPage(answers: Parameters<typeof stubApi>[0] = {}) {
  const browser = stubGeolocation();
  const server = stubApi(answers);
  const app = renderApp("/app/help");
  await screen.findByRole("heading", { level: 1, name: "Nearby Help" });
  const map = await screen.findByRole("region", { name: "Map of nearby help" }, { timeout: 5000 });
  const main = within(screen.getByRole("main"));
  return {
    ...app,
    ...server,
    browser,
    map,
    main,
    pressLocation: () => app.user.click(main.getByRole("button", { name: "Use my location" })),
    async searchSaddar() {
      await app.user.type(main.getByRole("combobox"), "saddar");
      await app.user.click(await main.findByRole("option"));
    },
    pressMap: () => fireEvent.click(map, { clientX: 200, clientY: 150 }),
    entries: () => main.findAllByRole("article"),
  };
}

test("opening the page asks for nothing: no position and no places", async () => {
  const { asked, browser, main } = await openPage();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(browser.asked).not.toHaveBeenCalled();
  expect(asked).toEqual([]);
  expect(main.getByText(/Choose a position first/)).toBeDefined();
});

test("the page starts with the Emergency button, without a number of its own", async () => {
  const { main } = await openPage();
  const heading = main.getByRole("heading", { level: 1 });
  expect(heading.nextElementSibling!.textContent).toContain("Emergency button");
  expect(screen.getByRole("main").textContent).not.toMatch(/\b(15|1122|1043|115|9\d\d)\b/);
});

test("the notice about listed places is there before anything is pressed", async () => {
  const { main } = await openPage();
  expect(main.getByText("A listed place is not a confirmed refuge. Call ahead when you can.")).toBeDefined();
});

test("her position gives a list with every detail", async () => {
  const { asked, browser, entries, main, pressLocation } = await openPage();
  await pressLocation();
  expect(main.getByText(/Your browser may ask/)).toBeDefined();
  act(() => browser.answer(HERE));
  const [police, unnamed] = (await entries()).map((entry) => within(entry));
  expect(asked.map(String)).toEqual(["lat=34&lon=71.5&radius_m=2000"]);
  expect(line(/^2 places within 2 km of your position/).textContent).toContain("closest first");
  expect(main.getAllByText(/straight line/).length).toBeGreaterThan(0);

  expect(police!.getByRole("heading", { name: "Tehkal Police Station" })).toBeDefined();
  expect(police!.getByText("تھانہ تہکال").dir).toBe("auto");
  expect(police!.getByText("Police, 450 m away")).toBeDefined();
  expect(police!.getByRole("link", { name: "Call Tehkal Police Station, 091 5278269" }).getAttribute("href")).toBe(
    "tel:0915278269",
  );
  expect(police!.getByText("From OpenStreetMap. Not verified.")).toBeDefined();
  expect(police!.getByText("Opening hours on the map: 24/7")).toBeDefined();
  const directions = police!.getByRole("link", { name: /^Directions to Tehkal Police Station/ });
  expect(directions.getAttribute("href")).toBe(POLICE.directions_url);
  expect(directions.getAttribute("rel")).toBe("noreferrer");

  expect(unnamed!.getByRole("heading", { name: "Hospital (no name on the map)" })).toBeDefined();
  expect(unnamed!.getByText("Hospital, 1.2 km away")).toBeDefined();
  expect(unnamed!.getByText("No phone number on the map")).toBeDefined();
  expect(unnamed!.getByText("Opening hours not known")).toBeDefined();
  expect(unnamed!.queryByText("From OpenStreetMap. Not verified.")).toBeNull();
  expect(screen.getByRole("main").textContent).not.toMatch(/\b(open now|closed)\b/i);
});

test("the position is not in the address, the history or the storage of the browser", async () => {
  const { browser, entries, pressLocation, router } = await openPage();
  const entriesBefore = window.history.length;
  await pressLocation();
  act(() => browser.answer({ lat: 34.0123, lon: 71.5432 }));
  await entries();
  const { pathname, search, hash, state } = router.state.location;
  expect({ pathname, search, hash, state }).toEqual({ pathname: "/app/help", search: "", hash: "", state: null });
  expect(window.history.length).toBe(entriesBefore);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])).not.toMatch(/34\.0123|71\.5432/);
});

const FAILURES: [string, (browser: ReturnType<typeof stubGeolocation>) => void, RegExp][] = [
  ["denied", (browser) => browser.fail(1), /does not share your position/],
  ["unavailable", (browser) => browser.fail(2), /could not be found/],
  ["outside_area", (browser) => browser.answer({ lat: 33.68, lon: 73.04 }), /outside Peshawar/],
];

test.each(FAILURES)("%s: the page explains it, and the search works", async (_, answer, explanation) => {
  const { asked, browser, entries, main, pressLocation, searchSaddar } = await openPage();
  await pressLocation();
  act(() => answer(browser));
  const text = main.getByText(explanation).textContent;
  expect(text).toMatch(/search for a place/i);
  expect(text).toMatch(/press on the map/i);
  expect(asked).toEqual([]);
  await searchSaddar();
  expect(await entries()).toHaveLength(2);
  expect(line(/within 2 km of Saddar/)).toBeDefined();
  expect(asked.map(String)).toEqual(["lat=34.002&lon=71.54&radius_m=2000"]);
});

test.each(FAILURES)("%s: a press on the map works, and so does asking again", async (_, answer, explanation) => {
  const { asked, browser, entries, main, pressLocation, pressMap } = await openPage();
  await pressLocation();
  act(() => answer(browser));
  pressMap();
  expect(await entries()).toHaveLength(2);
  expect(line(/within 2 km of the point you pressed/)).toBeDefined();
  expect(Number(asked[0]!.get("lat"))).toBeCloseTo(34, 2);

  await pressLocation();
  act(() => browser.answer(HERE));
  expect(await findLine(/within 2 km of your position/)).toBeDefined();
  expect(main.queryByText(explanation)).toBeNull();
});

test("a place that she chooses while the browser is still asking is not replaced later", async () => {
  const { browser, entries, pressLocation, searchSaddar } = await openPage();
  await pressLocation();
  await searchSaddar();
  act(() => browser.answer(HERE));
  await entries();
  expect(line(/within 2 km of Saddar/)).toBeDefined();
  expect(queryLine(/of your position/)).toBeNull();
});

test("asking again keeps the list, under the name of an earlier position, also when it fails", async () => {
  const { asked, browser, entries, main, map, pressLocation } = await openPage();
  await pressLocation();
  act(() => browser.answer(HERE));
  await entries();
  await pressLocation();
  expect(line(/^2 places within 2 km of your earlier position/)).toBeDefined();
  expect(main.getAllByRole("article")).toHaveLength(2);
  expect(within(map).getByRole("img", { name: "Your earlier position" })).toBeDefined();
  expect(queryLine(/of your position/)).toBeNull();
  act(() => browser.fail(2));
  expect(main.getByText(/could not be found/)).toBeDefined();
  expect(line(/^2 places within 2 km of your earlier position/)).toBeDefined();
  expect(asked).toHaveLength(1);

  await pressLocation();
  act(() => browser.answer({ lat: 34.02, lon: 71.55 }));
  expect(await findLine(/within 2 km of your position/)).toBeDefined();
  expect(asked).toHaveLength(2);
});

test("after she chose another place, her old position does not come back", async () => {
  const { browser, entries, main, pressLocation, searchSaddar } = await openPage();
  await pressLocation();
  act(() => browser.answer(HERE));
  await entries();
  await searchSaddar();
  await entries();
  await pressLocation();
  expect(line(/within 2 km of Saddar/)).toBeDefined();
  act(() => browser.fail(1));
  expect(line(/within 2 km of Saddar/)).toBeDefined();
  expect(main.queryByText(/earlier position/)).toBeNull();
});

test("an entry that she marks while the browser is asking is not named once it is off the list", async () => {
  const { asked, browser, entries, main, pressLocation, pressMap, user } = await openPage({
    nearby: () => (asked.length === 1 ? [POLICE] : [UNNAMED]),
  });
  pressMap();
  await entries();
  await pressLocation();
  await user.click(main.getByRole("button", { name: "Show Tehkal Police Station on the map" }));
  act(() => browser.answer({ lat: 34.02, lon: 71.58 }));
  await main.findByRole("article", { name: "Hospital (no name on the map)" });
  expect(main.queryByText(/^Marked on the map:/)).toBeNull();
});

test("a rough position says how rough it is", async () => {
  const { browser, main, pressLocation } = await openPage();
  await pressLocation();
  act(() => browser.answer(HERE, 3400));
  expect(main.getByText(/only to about 3.4 km/)).toBeDefined();
});

test("the type filter asks for these types only", async () => {
  const { asked, main, pressMap, user } = await openPage();
  pressMap();
  await user.click(main.getByRole("checkbox", { name: "Pharmacy" }));
  await user.click(main.getByRole("checkbox", { name: "Hospital" }));
  await waitFor(() => expect(asked.at(-1)!.getAll("types")).toEqual(["hospital", "pharmacy"]));
  await user.click(main.getByRole("checkbox", { name: "Hospital" }));
  await user.click(main.getByRole("checkbox", { name: "Pharmacy" }));
  expect(await findLine(/^2 places/)).toBeDefined();
});

test("a search for something near points to the type filter", async () => {
  const { main, user } = await openPage();
  await user.type(main.getByRole("combobox"), "hospital near me");
  expect(main.getByText(/finds places by name/).textContent).toContain("Show only");
});

test("an empty result does not mean that there is nothing, and offers a wider search", async () => {
  const { asked, main, pressMap, user } = await openPage({ nearby: (query) => (query.get("radius_m") === "10000" ? [POLICE] : []) });
  pressMap();
  expect(await main.findByText("Nothing is on the map within 2 km")).toBeDefined();
  expect(main.getByText(/The map is not complete/)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Look within 5 km" }));
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Listed places" })); // the button is gone
  expect(await main.findByText("Nothing is on the map within 5 km")).toBeDefined();
  await user.click(main.getByRole("button", { name: "Look within 10 km" }));
  expect(await findLine(/^1 place within 10 km/)).toBeDefined();
  expect(main.queryByRole("button", { name: /^Look within/ })).toBeNull();
  expect(asked.map((query) => query.get("radius_m"))).toEqual(["2000", "5000", "10000"]);
});

test("a full list says that there are more places", async () => {
  const { pressMap } = await openPage({
    nearby: () => Array.from({ length: 30 }, (_, i) => facility(`node-${i}`, { name: `Stop ${i}`, type: "transport" })),
  });
  pressMap();
  expect(await findLine(/^The 30 closest places within 2 km/)).toBeDefined();
});

test("a failed request keeps the position and can be tried again", async () => {
  let works = false;
  const { entries, main, pressMap, user } = await openPage({
    nearby: () => {
      if (!works) throw new TypeError("Failed to fetch");
      return [POLICE];
    },
  });
  pressMap();
  expect((await main.findByRole("alert")).textContent).toContain("We could not reach SheRoute.");
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await entries()).toHaveLength(1);
});

test("a list entry shows on the map, and a marker shows in the list", async () => {
  const { entries, main, map, pressMap, user } = await openPage();
  pressMap();
  const [police, unnamed] = await entries();
  const onMap = within(map);
  const marker = () => onMap.getByRole("button", { name: "Tehkal Police Station, Police" });
  expect(marker().getAttribute("aria-pressed")).toBe("false");

  const lineAtScroll: (string | undefined)[] = [];
  vi.mocked(Element.prototype.scrollIntoView).mockImplementation(
    () => void lineAtScroll.push(main.queryByText(/^Marked on the map:/)?.textContent),
  );
  await user.click(within(police!).getByRole("button", { name: "Show Tehkal Police Station on the map" }));
  expect(marker().getAttribute("aria-pressed")).toBe("true");
  expect(police!.getAttribute("aria-current")).toBe("true");
  // On a phone the map is further up. The line has to be there first, or it pushes the map away again.
  expect(lineAtScroll).toEqual(["Marked on the map: Tehkal Police Station"]);
  expect(main.getByText(/^Marked on the map:/).textContent).toContain("Tehkal Police Station");

  await user.click(onMap.getByRole("button", { name: "Hospital (no name on the map)" }));
  expect(unnamed!.getAttribute("aria-current")).toBe("true");
  expect(police!.getAttribute("aria-current")).toBeNull();
  await user.click(main.getByRole("button", { name: "Go to it in the list" }));
  expect(document.activeElement).toBe(within(unnamed!).getByRole("heading"));
});

test("the list comes before the map in the reading order", async () => {
  const { entries, map, pressMap } = await openPage();
  pressMap();
  const [first] = await entries();
  expect(first!.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("when the map pictures fail, the list still works", async () => {
  const { entries, main, map, pressMap, user } = await openPage();
  for (const picture of map.querySelectorAll("img.leaflet-tile")) fireEvent.error(picture);
  expect(main.getByText(/The map pictures could not be loaded\./).textContent).toContain("The list below still works.");
  pressMap();
  const [police] = await entries();
  expect(within(police!).getByRole("link", { name: /^Call/ })).toBeDefined();
  await user.click(within(police!).getByRole("button", { name: /on the map$/ }));
  expect(within(map).getByRole("button", { name: "Tehkal Police Station, Police" })).toBeDefined();
});

test("the end of the session leaves her text, her place, her choice and the map as they were", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { entries, fetchMock, main, map, searchSaddar, setMe, user } = await openPage({ me: "signed-in" });
  await searchSaddar();
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  await user.click(within((await entries())[0]!).getByRole("button", { name: /on the map$/ }));

  // Another request finds that the session is over. Later, the check who is signed in fails.
  await act(() => api.get("/api/trips").catch(() => {}));
  setMe("offline");
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 120_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1));

  expect(main.getByRole<HTMLInputElement>("combobox").value).toBe("Saddar");
  expect(main.getByRole<HTMLInputElement>("checkbox", { name: "Police" }).checked).toBe(true);
  expect(main.getByRole("region", { name: "Map of nearby help" })).toBe(map);
  expect(within(map).getByRole("img", { name: "Saddar" })).toBeDefined();
  expect(main.getByText(/^Marked on the map:/)).toBeDefined();
  expect(await entries()).toHaveLength(2);
  expect(line(/^2 places within 2 km of Saddar/)).toBeDefined();
  const marker = within(map).getByRole("button", { name: "Tehkal Police Station, Police" });
  expect(marker.getAttribute("aria-pressed")).toBe("true");
});

test("the view that she moved to stays when the places load again", async () => {
  // Leaflet slides to a new view, so a move is only visible after a moment.
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 500)));
  let answer!: (reply: unknown[]) => void;
  const { asked, entries, main, map, pressMap, user } = await openPage({
    nearby: (query) => (query.has("types") ? new Promise((resolve) => (answer = resolve)) : [POLICE, UNNAMED]),
  });
  const view = () => map.querySelector<HTMLElement>(".leaflet-map-pane")!.style.cssText;
  pressMap();
  await entries();
  const before = view();
  act(() => map.focus());
  fireEvent.keyDown(map, { keyCode: 39 }); // the right arrow
  await settle();
  const moved = view();
  expect(moved).not.toBe(before);
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  await act(async () => answer([POLICE]));
  await entries();
  await settle();
  expect(main.getByRole("region", { name: "Map of nearby help" })).toBe(map);
  expect(view()).toBe(moved);
});
