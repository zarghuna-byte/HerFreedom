import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Map as LeafletMap } from "leaflet";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { roomForSign } from "../../components/maps/room";
import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import {
  ACCOUNT,
  comeBackToTheTab,
  largeText,
  renderApp,
  stubGeolocation,
  stubMe,
  WAYS_TO_LOAD_AGAIN,
} from "../../test-utils";

type Facility = components["schemas"]["FacilityOut"];
type Search = components["schemas"]["NearbySearch"];

const facility = (id: string, values: Partial<Facility>): Facility => ({
  id,
  type: "hospital",
  name: null,
  name_en: null,
  name_ur: null,
  lat: 53.8,
  lon: -1.55,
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
  lat: 53.804,
});
const UNNAMED = facility("way-2", { distance_m: 1234, lat: 53.806 });
const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "Saddar",
  name_en: null,
  name_ur: null,
  lat: 53.802,
  lon: -1.51,
  near_area: "Cantonment",
  near_place: null,
};
const HERE = { lat: 53.8, lon: -1.55 };
const ALL_BUT_TRANSPORT = ["hospital", "clinic", "pharmacy", "police", "fire_station"];

const signInRequired = () =>
  Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 });

type Reply = unknown[] | Response | Promise<unknown[] | Response>;

/** Answers the page. `nearby` gets the body of the request for facilities. */
function stubApi({
  nearby = () => [POLICE, UNNAMED],
  me = "guest",
}: { nearby?: (search: Search) => Reply; me?: "guest" | "signed-in" } = {}) {
  let who: typeof me | "offline" = me;
  const asked: Search[] = [];
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), "http://test");
    if (url.pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      if (who === "signed-in") return Response.json(ACCOUNT);
      return signInRequired();
    }
    let reply: Reply = signInRequired();
    if (url.pathname === "/api/support-directory") return Response.json({ services: [], note: "Checked by hand." });
    if (url.pathname === "/api/places/search") reply = [SADDAR];
    if (url.pathname === "/api/facilities/nearby" && init?.method === "POST") {
      const search: Search = JSON.parse(String(init.body));
      asked.push(search);
      reply = nearby(search);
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

async function openPage(answers: Parameters<typeof stubApi>[0] = {}, options?: Parameters<typeof renderApp>[1]) {
  const browser = stubGeolocation();
  const server = stubApi(answers);
  const app = renderApp("/app/help", options);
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
  expect(asked).toMatchObject([{ point: HERE, radius_m: 2000 }]);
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

test("the position is not in an address, the history or the storage of the browser", async () => {
  const { browser, entries, fetchMock, pressLocation, router } = await openPage();
  const entriesBefore = window.history.length;
  await pressLocation();
  act(() => browser.answer({ lat: 53.8123, lon: -1.5068 }));
  await entries();
  // The servers on the way write addresses to their logs.
  expect(fetchMock.mock.calls.map(([url]) => String(url)).join()).not.toMatch(/34\.0123|71\.5432/);
  const { pathname, search, hash, state } = router.state.location;
  expect({ pathname, search, hash, state }).toEqual({ pathname: "/app/help", search: "", hash: "", state: null });
  expect(window.history.length).toBe(entriesBefore);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])).not.toMatch(/34\.0123|71\.5432/);
});

const FAILURES: [string, (browser: ReturnType<typeof stubGeolocation>) => void, RegExp][] = [
  ["denied", (browser) => browser.fail(1), /does not share your position/],
  ["unavailable", (browser) => browser.fail(2), /could not be found/],
  ["outside_area", (browser) => browser.answer({ lat: 33.68, lon: 73.04 }), /outside Leeds/],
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
  expect(asked).toMatchObject([{ point: { lat: 53.802, lon: -1.51 }, radius_m: 2000 }]);
});

test.each(FAILURES)("%s: a press on the map works, and so does asking again", async (_, answer, explanation) => {
  const { asked, browser, entries, main, pressLocation, pressMap } = await openPage();
  await pressLocation();
  act(() => answer(browser));
  pressMap();
  expect(await entries()).toHaveLength(2);
  expect(line(/within 2 km of the point you pressed/)).toBeDefined();
  expect(asked[0]!.point.lat).toBeCloseTo(53.815, 2);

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
  act(() => browser.answer({ lat: 53.82, lon: -1.50 }));
  expect(await findLine(/within 2 km of your position/)).toBeDefined();
  expect(asked).toHaveLength(2);
});

test("after 10 minutes it is her earlier position with its time, and only a press asks again", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-14T09:21:30Z"), toFake: ["Date"] }); // 09:21 in Leeds
  onTestFinished(() => void vi.useRealTimers());
  const { asked, browser, entries, main, map, pressLocation, user } = await openPage();
  await pressLocation();
  act(() => browser.answer(HERE, 3400));
  await entries();
  vi.setSystemTime(Date.parse("2026-12-14T09:31:00Z"));
  await comeBackToTheTab();
  expect(line(/^2 places within 2 km of your position, closest first/)).toBeDefined();
  const topButton = main.getByRole("button", { name: "Use my location" });

  vi.setSystemTime(Date.parse("2026-12-14T17:21:30Z"));
  await comeBackToTheTab();
  expect(line(/^2 places within 2 km of your earlier position from 09:21, closest first/)).toBeDefined();
  expect(within(map).getByRole("img", { name: "Your earlier position from 09:21" })).toBeDefined();
  expect(main.getByText(/^Your position was found at 09:21/).textContent).toBe(
    "Your position was found at 09:21, but only to about 3.4 km, and you may be somewhere else now. " +
      "Press “Use my location” to look again. Search for a place or press on the map instead.",
  );
  expect(main.getByText(/can be wrong by about 3\.4 km/).textContent).toBe(
    "Your earlier position from 09:21 is not exact, so these distances can be wrong by about 3.4 km. " +
      "The circle on the map shows where you may have been.",
  );
  expect(screen.getByRole("main").textContent).not.toMatch(/of your position|where you can be/);
  expect(browser.asked).toHaveBeenCalledTimes(1);
  expect(asked).toHaveLength(1);

  // Beside the list there is a second one. What comes of it is told under the first.
  const besideList = main.getAllByRole("button", { name: "Use my location" }).find((button) => button !== topButton)!;
  await user.click(besideList);
  expect(document.activeElement).toBe(topButton);
  expect(browser.asked).toHaveBeenCalledTimes(2);
  act(() => browser.fail(2));
  expect(line(/^2 places within 2 km of your earlier position from 09:21, closest first/)).toBeDefined();
  await user.click(topButton);
  act(() => browser.answer({ lat: 53.82, lon: -1.50 }));
  expect(await findLine(/^2 places within 2 km of your position, closest first/)).toBeDefined();
  expect(main.getAllByRole("button", { name: "Use my location" })).toEqual([topButton]);
});

test("a list without a place also says that the position is an old one", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-14T23:50:00Z"), toFake: ["Date"] }); // 23:50 in Leeds
  onTestFinished(() => void vi.useRealTimers());
  const { browser, main, pressLocation } = await openPage({ nearby: () => [] });
  await pressLocation();
  act(() => browser.answer(HERE, 3400));
  await main.findByText(/^Nothing is on the map within 2 km/);
  vi.setSystemTime(Date.parse("2026-12-15T09:00:00Z"));
  await comeBackToTheTab();
  expect(main.getByText(/^Your earlier position from 23:50 yesterday is not exact/)).toBeDefined();
  expect(main.getAllByRole("button", { name: "Use my location" })).toHaveLength(2);
});

test("a search that failed is sent again when she comes back, but not with an old position", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-14T09:21:30Z"), toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { asked, browser, main, pressLocation, user } = await openPage({ nearby: () => new Response("", { status: 500 }) });
  await pressLocation();
  act(() => browser.answer(HERE));
  await main.findByRole("button", { name: "Try again" });
  await comeBackToTheTab();
  await waitFor(() => expect(asked).toHaveLength(2));
  await main.findByRole("button", { name: "Try again" });

  vi.setSystemTime(Date.parse("2026-12-14T17:21:30Z"));
  await comeBackToTheTab();
  await act(async () => void window.dispatchEvent(new Event("online")));
  expect(asked).toHaveLength(2);
  await user.click(main.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(asked).toHaveLength(3));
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
  act(() => browser.answer({ lat: 53.82, lon: -1.47 }));
  await main.findByRole("article", { name: "Hospital (no name on the map)" });
  expect(main.queryByText(/^Marked on the map:/)).toBeNull();
});

test("a rough position says so again above the list, and the map shows how rough it is", async () => {
  const { browser, entries, main, map, pressLocation } = await openPage();
  const circle = () => map.querySelector(".leaflet-overlay-pane path.stroke-plum");
  await pressLocation();
  act(() => browser.answer(HERE, 3400));
  const [first] = await entries();
  const warning = main.getByText(/distances can be wrong by about 3\.4 km/);
  expect(warning.compareDocumentPosition(first!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(main.getAllByText(/only to about 3\.4 km/)).toHaveLength(1); // the message under the button
  expect(circle()).not.toBeNull();
  expect(warning.textContent).toContain("The circle on the map shows where you can be.");

  // It is as rough as before when it becomes her earlier position.
  await pressLocation();
  expect(main.getByText(/distances can be wrong by about 3\.4 km/)).toBeDefined();
  expect(circle()).not.toBeNull();

  act(() => browser.answer({ lat: 53.801, lon: -1.549 }, 30));
  expect(await findLine(/of your position/)).toBeDefined();
  expect(main.queryByText(/distances can be wrong/)).toBeNull();

  // Now the circle is larger than the map at its smallest zoom, so nobody can see it.
  await pressLocation();
  act(() => browser.answer(HERE, 40_000));
  expect((await main.findByText(/wrong by about 40 km/)).textContent).not.toContain("circle");
});

test("a position that is exact to 0 metres writes nothing into the map", async () => {
  const { browser, entries, map, pressLocation } = await openPage();
  const before = map.textContent;
  await pressLocation();
  act(() => browser.answer(HERE, 0));
  await entries();
  expect(map.textContent).toBe(before);
});

/** The zoom in the address of the pictures that are on top. Without animations, so it is there at once. */
async function openStillPage() {
  const page = await openPage({}, { reducedMotion: true });
  const { browser, main, map, pressLocation, user } = page;
  return {
    ...page,
    zoom() {
      const levels = [...map.querySelectorAll<HTMLElement>(".leaflet-tile-container")];
      const top = levels.sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex)).at(-1)!;
      return Number(top.querySelector("img")!.src.split("/")[3]);
    },
    zoomIn: () => user.click(main.getByRole("button", { name: "Zoom in" })),
    async findHer(accuracy: number) {
      await pressLocation();
      act(() => browser.answer(HERE, accuracy));
      await main.findByText(/^(Your position was found|Your device knows)/);
    },
  };
}

test("a press keeps the zoom that she chose. A search and a found position bring back the zoom of the list", async () => {
  const { entries, findHer, main, pressMap, searchSaddar, user, zoom, zoomIn } = await openStillPage();
  expect(zoom()).toBe(13);
  await zoomIn();
  await zoomIn();
  pressMap();
  await entries();
  expect(zoom()).toBe(15);
  await searchSaddar();
  expect(zoom()).toBe(13);

  // Also the same place again.
  await zoomIn();
  await user.clear(main.getByRole("combobox"));
  await searchSaddar();
  expect(zoom()).toBe(13);

  await zoomIn();
  await findHer(20);
  expect(zoom()).toBe(13);
  await zoomIn();
  await findHer(20);
  expect(zoom()).toBe(13);
});

test("the map shows the whole circle of a rough position, and goes back to its zoom afterwards", async () => {
  const { entries, findHer, main, pressMap, searchSaddar, user, zoom } = await openStillPage();
  await findHer(3400);
  expect(zoom()).toBe(11); // at 12, the circle is larger than the map
  await findHer(20);
  expect(zoom()).toBe(13);

  await findHer(15_000);
  expect(zoom()).toBe(10);
  await user.click(await main.findByRole("button", { name: "Look within 5 km" }));
  expect(zoom()).toBe(10);
  await searchSaddar();
  expect(zoom()).toBe(12); // the zoom of 5 km

  await findHer(15_000);
  expect(zoom()).toBe(10);
  pressMap();
  await entries();
  expect(zoom()).toBe(12); // she did not choose 10, the circle needed it
  await user.click(await main.findByRole("button", { name: "Look within 10 km" }));
  expect(zoom()).toBe(11);
});

test("a press after a rough position keeps the zoom that she chose there", async () => {
  const { entries, findHer, pressMap, zoom, zoomIn } = await openStillPage();
  await findHer(15_000);
  await zoomIn();
  expect(zoom()).toBe(11);
  pressMap();
  await entries();
  expect(zoom()).toBe(11);
});

/** What a screen reader has to say about the list. */
const announcedIn = (main: ReturnType<typeof within>) =>
  within(main.getByRole("region", { name: "Listed places" }))
    .queryAllByRole("status")
    .map(({ textContent }) => textContent)
    .join();

test("the first list is announced while it loads, in a part of the page that was there before", async () => {
  let answer!: (reply: unknown[]) => void;
  const { main, pressMap } = await openPage({ nearby: () => new Promise((resolve) => (answer = resolve)) });
  const [status, ...others] = within(main.getByRole("region", { name: "Listed places" })).getAllByRole("status");
  expect(others).toEqual([]);
  expect(status!.textContent).toBe("");
  pressMap();
  await waitFor(() => expect(status!.textContent).toBe("Loading nearby places"));
  expect(announcedIn(main)).toBe("Loading nearby places"); // once
  await act(async () => answer([POLICE]));
  await waitFor(() => expect(status!.textContent).toMatch(/^1 place within 2 km/));
});

test("a slow answer to a tick is announced after a moment", async () => {
  let answer!: (reply: unknown[]) => void;
  const { entries, main, pressMap, user } = await openPage({
    nearby: ({ types }) => (types!.length === 1 ? new Promise((resolve) => (answer = resolve)) : [POLICE, UNNAMED]),
  });
  pressMap();
  await entries();
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  expect(announcedIn(main)).toBe("");
  await waitFor(() => expect(announcedIn(main)).toBe("Loading nearby places"), { timeout: 2500 });
  await act(async () => answer([POLICE]));
  await waitFor(() => expect(announcedIn(main)).toMatch(/^1 place within 2 km/));
});

test("“Try again” is announced at once, also when the last list is still there", async () => {
  let reply = (): Reply => {
    throw new TypeError("Failed to fetch");
  };
  const { entries, main, pressMap, user } = await openPage({
    nearby: ({ types }) => (types!.length === 1 ? reply() : [POLICE, UNNAMED]),
  });
  pressMap();
  await entries();
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  const button = await main.findByRole("button", { name: "Try again" });
  expect(announcedIn(main)).toMatch(/^1 place from the last list/);
  reply = () => new Promise(() => {});
  await user.click(button);
  await waitFor(() => expect(announcedIn(main)).toBe("Loading nearby places"), { timeout: 500 });
});

test("an empty list after a rough position says that the position was rough", async () => {
  const { browser, main, pressLocation, pressMap } = await openPage({ nearby: () => [] });
  await pressLocation();
  act(() => browser.answer(HERE, 3400));
  await main.findByText(/^Nothing is on the map within 2 km/);
  expect(announcedIn(main)).toMatch(/Your position is not exact\. .* 3\.4 km/);
  pressMap();
  await waitFor(() => expect(announcedIn(main)).toMatch(/^Nothing is on the map/));
  expect(announcedIn(main)).not.toMatch(/not exact/);
});

test("each tick is announced once, with the final count", async () => {
  let answer!: (reply: unknown[]) => void;
  const { entries, main, pressMap, user } = await openPage({
    nearby: ({ types }) => (types!.length === 1 ? new Promise((resolve) => (answer = resolve)) : [POLICE, UNNAMED]),
  });
  const list = within(main.getByRole("region", { name: "Listed places" }));
  const announced = () => list.getAllByRole("status").map(({ textContent }) => textContent).join();
  pressMap();
  await entries();
  expect(announced()).toMatch(/^2 places within 2 km/);

  await user.click(main.getByRole("checkbox", { name: "Police" }));
  expect(line(/^1 place from the last list/)).toBeDefined(); // to read, not announced
  expect(announced()).toBe("");
  await act(async () => answer([POLICE]));
  await findLine(/^1 place within 2 km/);
  expect(announced()).toMatch(/^1 place within 2 km .* Only: Police$/);

  // A type that is not in the last list.
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  await findLine(/^2 places within 2 km/);
  await user.click(main.getByRole("checkbox", { name: "Transport stop" }));
  expect(announced()).toBe("");
  await act(async () => answer([facility("node-3", { type: "transport", name: "Firdous" })]));
  await findLine(/^1 place within 2 km/);
  expect(announced()).toMatch(/ Only: Transport stop$/);
});

test("transport stops are left out until she ticks them, and the page says so beside the filter", async () => {
  const { asked, main, pressMap, user } = await openPage();
  const filter = main.getByRole("group", { name: "Show only" });
  expect(filter.textContent).toContain("every type except transport stops");
  pressMap();
  expect(await findLine(/^2 places/)).toBeDefined();
  await user.click(main.getByRole("checkbox", { name: "Transport stop" }));
  await waitFor(() => expect(asked.map(({ types }) => types)).toEqual([ALL_BUT_TRANSPORT, ["transport"]]));
});

test("the type filter asks for these types only, and the list names them", async () => {
  const { asked, main, pressMap, user } = await openPage();
  pressMap();
  expect((await findLine(/^2 places/)).textContent).toMatch(/closest first$/);
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  await user.click(main.getByRole("checkbox", { name: "Hospital" }));
  await waitFor(() => expect(asked.at(-1)!.types).toEqual(["hospital", "police"]));
  expect((await findLine(/^2 places within/)).textContent).toMatch(/closest first\. Only: Hospital, Police$/);
  await user.click(main.getByRole("checkbox", { name: "Hospital" }));
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  expect((await findLine(/^2 places within/)).textContent).toMatch(/closest first$/);
});

test("a search for something near points to the type filter", async () => {
  const { main, user } = await openPage();
  await user.type(main.getByRole("combobox"), "hospital near me");
  expect(main.getByText(/finds places by name/).textContent).toContain("Show only");
});

test("an empty result does not mean that there is nothing, and offers a wider search", async () => {
  const { asked, main, pressMap, user } = await openPage({ nearby: (search) => (search.radius_m === 10_000 ? [POLICE] : []) });
  pressMap();
  // Transport stops were not looked for, so it does not say that there is nothing at all.
  expect(
    await main.findByText("Nothing is on the map within 2 km for: Hospital, Clinic, Pharmacy, Police, Fire station"),
  ).toBeDefined();
  expect(main.getByText(/The map is not complete/)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Look within 5 km" }));
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Listed places" })); // the button is gone
  expect(await main.findByText(/^Nothing is on the map within 5 km for: /)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Look within 10 km" }));
  expect(await findLine(/^1 place within 10 km/)).toBeDefined();
  expect(main.queryByRole("button", { name: /^Look within/ })).toBeNull();
  expect(asked.map(({ radius_m }) => radius_m)).toEqual([2000, 5000, 10_000]);
});

test("an empty result with a ticked type is about this type only", async () => {
  const { main, pressMap, user } = await openPage({ nearby: ({ types }) => (types!.length === 1 ? [] : [UNNAMED]) });
  pressMap();
  await findLine(/^1 place within/);
  await user.click(main.getByRole("checkbox", { name: "Police" }));
  expect(await main.findByText("Nothing is on the map within 2 km for: Police")).toBeDefined();
  expect(main.queryByText(/Nothing is on the map within 2 km$/)).toBeNull();
});

const many = (length: number) =>
  Array.from({ length }, (_, i) => facility(`node-${i}`, { name: `Clinic ${i}`, type: "clinic" }));

test("a full list says how to see more, because a wider search would find the same places", async () => {
  const { entries, main, pressMap, user } = await openPage({ nearby: ({ limit }) => many(limit) });
  pressMap();
  expect(await entries()).toHaveLength(30);
  expect(line(/^The 30 closest places within 2 km/)).toBeDefined();
  expect(main.getByText("There are more places within 2 km. Tick a type to see them.")).toBeDefined();
  expect(main.queryByRole("button", { name: /^Look within/ })).toBeNull();

  await user.click(main.getByRole("checkbox", { name: "Clinic" }));
  expect(await main.findByText(/^There are more places of this type within 2 km\. Choose another position/)).toBeDefined();
  await user.click(main.getByRole("checkbox", { name: "Hospital" }));
  expect(await main.findByText("There are more places within 2 km. Tick fewer types to see them.")).toBeDefined();
});

test("thirty places are not more than the list can show", async () => {
  const { entries, main, pressMap } = await openPage({ nearby: () => many(30) });
  pressMap();
  expect(await entries()).toHaveLength(30);
  expect(line(/^30 places within 2 km/)).toBeDefined();
  expect(main.queryByText(/There are more places/)).toBeNull();
  expect(main.getByRole("button", { name: "Look within 5 km" })).toBeDefined();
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

test.each(WAYS_TO_LOAD_AGAIN)("the focus goes to the heading of the list when %s", async (_, loadAgain) => {
  let reply = (): Reply => {
    throw new TypeError("Failed to fetch");
  };
  const { entries, main, pressMap } = await openPage({ nearby: () => reply() });
  pressMap();
  const button = await main.findByRole("button", { name: "Try again" });
  let finish!: (places: unknown[]) => void;
  reply = () => new Promise((resolve) => (finish = resolve));
  await loadAgain(button);
  const heading = main.getByRole("heading", { name: "Listed places" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  const told = () => main.getAllByRole("status").map((status) => status.textContent).filter((text) => text && text !== "0 services");
  expect(told()).toEqual(["Loading nearby places"]);
  await act(async () => finish([POLICE]));
  expect(await entries()).toHaveLength(1);
  expect(document.activeElement).toBe(heading);
});

test("without a network, the filter still works on the list that is there", async () => {
  let offline = false;
  const { asked, entries, main, pressMap, user } = await openPage({
    nearby: ({ types }) => {
      if (offline) throw new TypeError("Failed to fetch");
      return [POLICE, UNNAMED].filter(({ type }) => types!.includes(type));
    },
  });
  const names = () => main.queryAllByRole("article").map((entry) => within(entry).getByRole("heading").textContent);
  pressMap();
  await entries();
  offline = true;
  const [police, transport] = ["Police", "Transport stop"].map((name) => main.getByRole("checkbox", { name }));

  await user.click(police!);
  expect(names()).toEqual(["Tehkal Police Station"]); // at once
  expect((await main.findByRole("alert")).textContent).toContain("We could not reach SheRoute.");
  expect(names()).toEqual(["Tehkal Police Station"]);
  expect(line(/^1 place from the last list\. There can be more\. Only: Police$/)).toBeDefined();
  expect(main.queryByRole("button", { name: /^Look within/ })).toBeNull();

  await user.click(police!);
  await waitFor(() => expect(asked).toHaveLength(3));
  expect(names()).toHaveLength(2);

  // Nothing is known about a type that was not loaded, and the page does not say that there is nothing.
  await user.click(transport!);
  await main.findByRole("alert");
  expect(names()).toEqual([]);
  expect(main.queryByText(/Nothing is on the map/)).toBeNull();

  await user.click(transport!);
  expect(names()).toHaveLength(2);
  offline = false;
  await user.click(await main.findByRole("button", { name: "Try again" }));
  expect(await findLine(/^2 places within 2 km/)).toBeDefined();
});

test("the list of one position is never shown for another", async () => {
  let offline = false;
  const { entries, main, pressMap, searchSaddar } = await openPage({
    nearby: () => {
      if (offline) throw new TypeError("Failed to fetch");
      return [POLICE];
    },
  });
  pressMap();
  await entries();
  offline = true;
  await searchSaddar();
  await main.findByRole("alert");
  expect(main.queryAllByRole("article")).toEqual([]);
});

test("coming back to the browser tab does not send her position again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { asked, entries, fetchMock, pressMap } = await openPage();
  pressMap();
  await entries();
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 3_600_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1)); // so the browser did tell the page
  expect(asked).toHaveLength(1);
});

test("the places around her are forgotten when she leaves the page", async () => {
  const { asked, entries, main, pressMap, router } = await openPage();
  pressMap();
  await entries();
  await act(() => router.navigate("/app"));
  await act(() => router.navigate("/app/help"));
  await main.findByText(/Choose a position first/);
  const map = await main.findByRole("region", { name: "Map of nearby help" });
  fireEvent.click(map, { clientX: 200, clientY: 150 });
  await waitFor(() => expect(asked).toHaveLength(2)); // the same question, and no answer was kept
  expect(asked[1]).toEqual(asked[0]);
});

test("the page says once, near the list, that directions open without a start", async () => {
  const { main } = await openPage();
  const line = main.getByText(/“Directions” opens OpenStreetMap with the place as the destination\. You type your start there\./);
  expect(line.closest("section")).toBe(main.getByRole("heading", { name: "Listed places" }).closest("section"));
});

test("the page does not promise emergency care", async () => {
  const { main } = await openPage();
  expect(main.getByText(/Not every hospital or clinic has emergency care\./)).toBeDefined();
});

test("before she presses the button, she knows what her position is used for", async () => {
  const { main } = await openPage();
  const button = main.getByRole("button", { name: "Use my location" });
  const text = document.getElementById(button.getAttribute("aria-describedby")!)!.textContent;
  expect(text).toContain("only when you press this button");
  expect(text).toContain("to list places and to move the map");
  expect(text).toContain("the server of the map pictures can see which area you look at");
  expect(text).toContain("SheRoute does not save your position");
});

test("a list entry shows on the map, and a marker shows in the list", async () => {
  const { entries, main, map, pressMap, user } = await openPage();
  pressMap();
  const [police, unnamed] = await entries();
  const onMap = within(map);
  const marker = () => onMap.getByRole("button", { name: "Tehkal Police Station, Police" });
  expect(marker().getAttribute("aria-pressed")).toBe("false");

  await user.click(within(police!).getByRole("button", { name: "Show Tehkal Police Station on the map" }));
  expect(marker().getAttribute("aria-pressed")).toBe("true");
  expect(police!.getAttribute("aria-current")).toBe("true");
  // The map itself, because its section with the heading is taller than the screen of a phone held sideways.
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(map);
  expect(main.getByText(/^Marked on the map:/).textContent).toContain("Tehkal Police Station");

  await user.click(onMap.getByRole("button", { name: "Hospital (no name on the map)" }));
  expect(unnamed!.getAttribute("aria-current")).toBe("true");
  expect(police!.getAttribute("aria-current")).toBeNull();
  await user.click(main.getByRole("button", { name: "Go to it in the list" }));
  expect(document.activeElement).toBe(within(unnamed!).getByRole("heading"));
});

test("with large text, “Show on the map” leaves room for the larger zoom buttons", async () => {
  const move = vi.spyOn(LeafletMap.prototype, "panInside");
  largeText();
  const { entries, main, pressMap, user } = await openPage();
  pressMap();
  await entries();
  await user.click(main.getByRole("button", { name: "Show Tehkal Police Station on the map" }));
  expect(move.mock.lastCall![1]).toEqual(roomForSign());
});

test("a phone number stays on one line: she may read it aloud", async () => {
  const { entries, pressMap } = await openPage();
  pressMap();
  const [police] = await entries();
  const link = within(police!).getByRole("link", { name: "Call Tehkal Police Station, 091 5278269" });
  const number = within(link).getByText("091 5278269");
  expect(number.className).toContain("whitespace-nowrap");
  // Its size follows this element, which is as wide as the column of the card.
  expect(link.parentElement!.className).toContain("@container");
});

test("the Tab key follows the screen: the map is before the list on a phone and beside it on a wide screen", async () => {
  const { entries, main, map, pressMap, setWidth, user } = await openPage({}, { width: "phone" });
  pressMap();
  const [first] = await entries();
  const listIsFirst = () => !!(first!.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(listIsFirst()).toBe(false);
  // It leads past the map.
  await user.click(main.getByText("Go to the list"));
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Listed places" }));

  act(() => setWidth("wide"));
  expect(listIsFirst()).toBe(true);
  expect(main.getByRole("region", { name: "Map of nearby help" })).toBe(map); // turning a tablet keeps the map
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
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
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
    nearby: ({ types }) =>
      types!.length === 1 ? new Promise((resolve) => (answer = resolve)) : [POLICE, UNNAMED],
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
