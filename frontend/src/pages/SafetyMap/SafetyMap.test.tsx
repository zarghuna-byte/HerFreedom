import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Map as LeafletMap } from "leaflet";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import { api } from "../../services/api";
import { roomForSign } from "../../components/maps/room";
import { ACCOUNT, largeText, listenIn, renderApp, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";
import { FACILITIES, GROUPS, hotspots, incidents, REPORTS, SADDAR, STREETS, SUMMARY } from "./fixtures";

type Reply = object | Promise<object>;
type Answers = Partial<Record<"incidents" | "hotspots" | "facilities" | "layers" | "area-summary" | "collisions", () => Reply>>;

const failure = (status: number, code: string, message: string) => Response.json({ detail: { code, message } }, { status });
const failed = () => failure(500, "server_error", "The server has a problem.");
const signInRequired = () => failure(401, "sign_in_required", "Please sign in first.");

/** Answers the page. Without other answers it is a new installation with places and no reports. */
function stubApi(answers: Answers, me: "guest" | "signed-in") {
  let who: typeof me | "offline" = me;
  const usual: Required<Answers> = {
    incidents: () => incidents([]),
    hotspots: () => hotspots(),
    facilities: () => FACILITIES,
    layers: () => STREETS,
    "area-summary": () => SUMMARY,
    collisions: () => failed(),
  };
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const { pathname } = new URL(String(input), "http://test");
    if (pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      return who === "signed-in" ? Response.json(ACCOUNT) : signInRequired();
    }
    if (pathname === "/api/places/search") return Response.json([SADDAR]);
    const what = pathname.replace("/api/map/", "") as keyof Answers;
    if (!(what in usual)) return signInRequired();
    const reply = await (answers[what] ?? usual[what])();
    return reply instanceof Response ? reply : Response.json(reply);
  });
  vi.stubGlobal("fetch", fetchMock);
  /** The addresses of all requests to one endpoint of the map. */
  const asked = (what: keyof Answers) =>
    fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith(`/api/map/${what}`));
  return { asked, fetchMock, setMe: (next: typeof who) => (who = next) };
}

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

const MANY_REPORTS: Answers = { incidents: () => incidents(), hotspots: () => hotspots(GROUPS) };
const HOTSPOTS = "Groups of reports (hotspots)";
const LAYERS = ["Reports", HOTSPOTS, "Public places", "Walkways", "Lighting"];
const PATTERN = "A pattern in reports, not proof that a place is dangerous.";
const GROUP_A = "Group A, about 400 m from City Hospital: 22 reports, January 2026 to November 2026";
const EMPTY_IS_NOT_LOW = /An empty part of the map does not mean lower risk\./;

async function openPage(answers: Answers = {}, me: "guest" | "signed-in" = "guest") {
  const server = stubApi(answers, me);
  const app = renderApp("/app/map");
  await screen.findByRole("heading", { level: 1, name: "Safety Map" });
  const map = await screen.findByRole("region", { name: "Safety map of Leeds" }, { timeout: 5000 });
  const main = within(screen.getByRole("main"));
  const layer = (name: string) => within(main.getByRole("region", { name }));
  await layer("Public places").findByText("The API explains the places.");
  return {
    ...app,
    ...server,
    map,
    main,
    layer,
    onMap: within(map),
    mapSection: within(main.getByRole("complementary", { name: "Map details" })),
    chosen: () => main.getByRole("status", { name: "Chosen on the map" }),
    legend: () => main.getByRole("list", { name: "Signs on the map" }).textContent,
    /** What a screen reader hears about loading. The words of the search field are not part of it. */
    loadingMessages: () =>
      main.getAllByRole("status").map((status) => status.textContent).filter((text) => /loading/i.test(text)),
    pressMap: () => fireEvent.click(map, { clientX: 200, clientY: 150 }),
    /** She returns to the tab, so the page asks for the reports and the groups again. */
    comeBack: () => act(() => focusManager.onFocus()),
    /** Opens every closed list, as she would to read them all. */
    openLists: async () => {
      for (const summary of document.querySelectorAll("main summary")) await app.user.click(summary);
    },
    /** What the page sent about a point. */
    questions: () =>
      server.fetchMock.mock.calls
        .filter(([url]) => url === "/api/map/area-summary")
        .map(([, init]) => JSON.parse(String(init!.body))),
  };
}

// No reports, few reports, and reports that did not come

test("an empty map says that no reports does not mean lower risk", async () => {
  const { layer, main, onMap } = await openPage({ incidents: () => incidents([], "The API has no reports.") });
  expect((await main.findAllByText("The API has no reports.")).length).toBeGreaterThan(0);
  expect(main.getByText(EMPTY_IS_NOT_LOW)).toBeDefined();
  expect(layer("Reports").getByText("The API explains the reports.")).toBeDefined();
  expect(onMap.queryByRole("button", { name: /report/ })).toBeNull();
  expect(main.getByRole("link", { name: "Report a problem" }).getAttribute("href")).toBe("/app/reports");
});

test("with fewer than 30 reports, the page shows the reason and the note of the API and no group", async () => {
  const { layer, legend, main, onMap } = await openPage({ incidents: () => incidents() });
  const reason = await layer(HOTSPOTS).findByText("The API has too few reports to look.");
  expect(onMap.queryByRole("button", { name: /^Group/ })).toBeNull();
  expect(main.queryByText(PATTERN)).toBeNull();
  expect(legend()).not.toContain("Group");
  expect(main.getByText(EMPTY_IS_NOT_LOW)).toBeDefined(); // also when there are some reports
  // The reason alone could read as "nothing is here". Only the note says what the search can miss.
  expect(reason.nextElementSibling!.textContent).toBe("The API explains the groups.");
  expect(main.getAllByText("The API has too few reports to look.")).toHaveLength(1);
});

test("while the reports load, nothing reads as if there were none", async () => {
  let answer!: (reply: object) => void;
  const { main } = await openPage({ incidents: () => new Promise((resolve) => (answer = resolve)) });
  expect(main.getByText("The reports are loading. The map does not show them yet.")).toBeDefined();
  expect(main.queryByText(/^No |None/)).toBeNull();
  await act(async () => answer(incidents([], "The API has no reports.")));
  expect((await main.findAllByText("The API has no reports.")).length).toBeGreaterThan(0);
});

test("reports that did not load are never an empty map, and she can try again", async () => {
  let works = false;
  const { layer, main, onMap, user } = await openPage({ incidents: () => (works ? incidents() : failed()) });
  const alert = await main.findByRole("alert");
  expect(alert.textContent).toContain("The reports did not load");
  expect(alert.textContent).toContain("The server has a problem.");
  expect(layer("Reports").getByText(/did not load/)).toBeDefined();
  expect(main.queryByText("The API counts the reports.")).toBeNull();
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await onMap.findByRole("button", { name: /^2 reports/ })).toBeDefined();
});

test("when the newest reports and groups do not load, the old ones stay and the page says from when they are", async () => {
  let answer = (reply: object): Reply => reply;
  const { comeBack, layer, loadingMessages, main, mapSection, onMap, user } = await openPage({
    incidents: () => answer(incidents()),
    hotspots: () => answer(hotspots(GROUPS)),
  });
  await onMap.findByRole("button", { name: /^2 reports/ });
  await onMap.findAllByRole("button", { name: /^Group A/ });
  expect(main.queryByText(/newest .*did not load/i)).toBeNull();

  answer = failed;
  comeBack();
  const alert = await main.findByRole("alert"); // one for both
  expect(alert.textContent).toMatch(
    /^The newest reports and groups of reports did not load ?The map and the lists show what they had at \d\d:\d\d\. The server has a problem\.$/,
  );
  const old = (what: string) => new RegExp(`^The newest ${what} did not load\\. This list shows what it had at \\d\\d:\\d\\d\\.$`);
  expect(layer("Reports").getByText(old("reports"))).toBeDefined();
  expect(layer(HOTSPOTS).getByText(old("groups of reports"))).toBeDefined();
  expect(mapSection.getByText("Not the newest: reports, groups of reports.")).toBeDefined();
  expect(onMap.getByRole("button", { name: /^2 reports/ })).toBeDefined();
  expect(layer(HOTSPOTS).getAllByRole("article")).toHaveLength(2);

  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  answer = (reply) => gate.then(() => reply);
  await user.click(main.getByRole("button", { name: "Try again" })); // one press asks for both
  const box = mapSection.getByText(/^2 groups of reports are/).closest("[role=status]")!;
  // One line, or the map would move.
  expect(box.textContent).toMatch(/^Loading the newest: reports, groups of reports\.2 groups/);
  // The words in the other places are for the eye. The box at the map tells a screen reader, once.
  for (const text of [
    main.getByText(/^Loading the newest reports\. The map and the list show what they had at \d\d:\d\d\.$/),
    layer("Reports").getByText("Loading the newest reports."),
    layer(HOTSPOTS).getByText("Loading the newest groups of reports."),
  ])
    expect(text.closest("[role=status]")).toBeNull();
  expect(loadingMessages()).toHaveLength(1);
  await act(async () => open());
  await waitFor(() => expect(main.queryByText(/newest .*did not load|loading the newest|not the newest/i)).toBeNull());
  expect(box.textContent).toMatch(/^2 groups/);
  expect(mapSection.getByText("The newest have loaded: groups of reports.")).toBeDefined();
});

test("each thing that happens to old data is told once", async () => {
  let works = true;
  const answer = (reply: object) =>
    new Promise<object>((resolve) => setTimeout(() => resolve(works ? reply : failed()), 20));
  const { comeBack, layer, main, user } = await openPage({
    incidents: () => answer(incidents()),
    hotspots: () => answer(hotspots(GROUPS)),
  });
  await layer(HOTSPOTS).findAllByRole("article");
  const said = listenIn(screen.getByRole("main"));
  const hears = async (...words: unknown[]) => {
    await waitFor(() => expect(said).toHaveLength(words.length));
    expect(said.splice(0)).toEqual(words);
  };
  const bothFailed = expect.stringMatching(/^The newest reports and groups of reports did not load/);
  const bothLoad = expect.stringMatching(/^Loading the newest: reports, groups of reports\./);
  const groupsStillLoad = expect.stringMatching(/^Loading the newest: groups of reports\./); // the reports answer first
  const tryAgain = () => user.click(main.getByRole("button", { name: "Try again" }));

  works = false;
  comeBack();
  await hears(bothFailed);
  await tryAgain();
  await hears(bothLoad, groupsStillLoad, bothFailed);
  works = true;
  await tryAgain();
  await hears(
    bothLoad,
    "The API counts the reports.",
    groupsStillLoad,
    "The newest have loaded: groups of reports.",
  );
  expect(main.queryByRole("alert")).toBeNull();

  // The good news is old now. Nothing that changes later says it again.
  await user.click(layer("Walkways").getByRole("checkbox"));
  await layer("Walkways").findAllByText(/none is mapped|about \d+ km|less than 1 km/);
  await user.click(layer(HOTSPOTS).getByRole("checkbox"));
  await user.click(layer(HOTSPOTS).getByRole("checkbox"));
  await layer(HOTSPOTS).findAllByRole("article");
  expect(said.length).toBeGreaterThan(0);
  expect(said.filter((words) => /newest/.test(words))).toEqual([]);
});

const tooBusy = () => failure(503, "too_busy", "The API is too busy.");

test.each<[string, number, number]>([
  ["the reports first", 10, 60],
  ["the groups first", 60, 10],
])("one lost connection gives one message, %s", async (_, reportsAfter, groupsAfter) => {
  let works = false;
  const after = (time: number, reply: object) =>
    new Promise<Reply>((resolve) => setTimeout(() => resolve(works ? reply : failed()), time)) as Reply;
  const { asked, layer, main, onMap, user } = await openPage({
    incidents: () => after(reportsAfter, incidents()),
    hotspots: () => after(groupsAfter, hotspots(GROUPS)),
  });
  const message = /^The reports and groups of reports did not load ?The server has a problem\.$/;
  expect((await main.findByRole("alert")).textContent).toMatch(message);
  const said = listenIn(screen.getByRole("main"));
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect((await main.findByRole("alert")).textContent).toMatch(message);
  expect(said.filter((words) => /did not load/.test(words))).toEqual([expect.stringMatching(message)]);
  // The lists say it too, for the eye.
  expect(layer("Reports").getByText("The reports did not load, so this list does not show them.")).toBeDefined();
  expect(layer(HOTSPOTS).getByText("The groups of reports did not load, so this list does not show them.")).toBeDefined();

  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await onMap.findByRole("button", { name: /^2 reports/ })).toBeDefined();
  expect((await onMap.findAllByRole("button", { name: /^Group A/ })).length).toBeGreaterThan(0);
  expect([asked("incidents").length, asked("hotspots").length]).toEqual([3, 3]);
  expect(main.queryByRole("alert")).toBeNull();
});

test("when only one of the two did not load, the message names that one", async () => {
  let answer: Answers = { incidents: failed, hotspots: failed };
  const { layer, main, user } = await openPage({
    incidents: () => (answer.incidents ?? incidents)(),
    hotspots: () => (answer.hotspots ?? (() => hotspots(GROUPS)))(),
  });
  const tryAgain = () => user.click(main.getByRole("button", { name: "Try again" }));
  await main.findByText("The reports and groups of reports did not load");

  answer = { incidents: failed };
  await tryAgain();
  await layer(HOTSPOTS).findAllByRole("article");
  expect((await main.findByRole("alert")).textContent).toMatch(/^The reports did not load ?The server has a problem\.$/);

  answer = { hotspots: failed };
  await tryAgain();
  await main.findAllByText("The API counts the reports.");
  expect(main.queryByRole("alert")).toBeNull();
});

test.each<["incidents" | "hotspots", RegExp]>([
  [
    "incidents",
    /^The reports did not load, and neither did the newest groups of reports ?The map and the list show the groups of reports that they had at \d\d:\d\d\. The server has a problem\.$/,
  ],
  [
    "hotspots",
    /^The groups of reports did not load, and neither did the newest reports ?The map and the list show the reports that they had at \d\d:\d\d\. The server has a problem\.$/,
  ],
])("when both fail and the %s never loaded, the message calls only the other one old", async (neverLoaded, message) => {
  let works = true;
  const { comeBack, main } = await openPage({
    incidents: () => (works && neverLoaded !== "incidents" ? incidents() : failed()),
    hotspots: () => (works && neverLoaded !== "hotspots" ? hotspots(GROUPS) : failed()),
  });
  const alert = await main.findByRole("alert");
  expect(alert.textContent).toMatch(/^The (reports|groups of reports) did not load ?The server has a problem\.$/);

  works = false;
  comeBack();
  await main.findByText(/, and neither did the newest/);
  expect(main.getByRole("alert").textContent).toMatch(message);
});

test("two reasons are both in the one message", async () => {
  const { main } = await openPage({ incidents: failed, hotspots: tooBusy });
  expect((await main.findByRole("alert")).textContent).toMatch(
    /^The reports and groups of reports did not load ?The server has a problem\. The API is too busy\.$/,
  );
});

test("groups that did not load keep their message when she turns the reports off", async () => {
  const { layer, main, user } = await openPage({ incidents: failed, hotspots: failed });
  await main.findByRole("alert");
  await user.click(layer("Reports").getByRole("checkbox", { name: "Show reports" }));
  expect(main.getAllByRole("alert")).toEqual([layer(HOTSPOTS).getByRole("alert")]);
  expect(layer(HOTSPOTS).getByRole("alert").textContent).toMatch(/^The groups of reports did not load/);
});

test("while the groups still load, she reads above the map that the reports did not", async () => {
  const { main } = await openPage({ incidents: failed, hotspots: () => new Promise(() => {}) });
  expect(await main.findByText("The reports did not load. The map does not show them.")).toBeDefined();
});

test("the groups can take 45 seconds, and she does not wait that long to try the reports again", async () => {
  let finish!: (reply: object) => void;
  let works = false;
  const { main, onMap, user } = await openPage({
    incidents: () => (works ? incidents() : failed()),
    hotspots: () => new Promise((resolve) => (finish = resolve)),
  });
  await main.findByText("The reports did not load. The map does not show them.");
  expect(main.queryByRole("alert")).toBeNull(); // the groups can fail in the same moment
  const alert = await main.findByRole("alert", undefined, { timeout: 5_000 }); // after 3 seconds
  expect(alert.textContent).toMatch(/^The reports did not load ?The server has a problem\.$/);
  expect(main.queryByText("The reports did not load. The map does not show them.")).toBeNull();

  await act(async () => finish(failed()));
  await waitFor(() =>
    expect(main.getByRole("alert").textContent).toMatch(/^The reports and groups of reports did not load/),
  );
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await onMap.findByRole("button", { name: /^2 reports/ })).toBeDefined();
});

test("a layer that did not load is told by its own message only", async () => {
  let works = true;
  const { layer, mapSection, user } = await openPage({ layers: () => (works ? STREETS : failed()) });
  const said = listenIn(screen.getByRole("main"));
  works = false;
  await user.click(layer("Walkways").getByRole("checkbox"));
  await layer("Walkways").findByRole("alert");
  expect(mapSection.getByText("Not on the map, because it did not load: walkways.")).toBeDefined();
  expect(said.filter((words) => /did not load/.test(words))).toEqual([
    expect.stringMatching(/^The walkways did not load/),
  ]);
});

test("when “Try again” brings the newest groups only, a screen reader hears it at the map", async () => {
  let groups: () => Reply = () => hotspots(GROUPS);
  const { comeBack, layer, mapSection, user } = await openPage({
    incidents: () => incidents(),
    hotspots: () => groups(),
  });
  await layer(HOTSPOTS).findAllByRole("article");
  const box = mapSection.getByText(/^2 groups of reports are/).closest("[role=status]")!;
  expect(box.textContent).toMatch(/^2 groups/);

  for (let time = 1; time <= 2; time++) {
    groups = failed;
    comeBack();
    await layer(HOTSPOTS).findByRole("alert");
    expect(mapSection.getByText("Not the newest: groups of reports.").closest("[role=status]")).toBeNull();
    let finish!: (reply: object) => void;
    groups = () => new Promise((resolve) => (finish = resolve));
    await user.click(layer(HOTSPOTS).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(box.textContent).toMatch(/^Loading the newest: groups of reports\.2 groups/));
    await act(async () => finish(hotspots(GROUPS))); // the same ones, so no other words on the page change
    const news = await mapSection.findByText("The newest have loaded: groups of reports.");
    expect(news.closest("[role=status]")!.textContent).toBe("The newest have loaded: groups of reports.");
    expect(box.isConnected).toBe(true); // a new element would not be told
  }
});

test("a layer with old data that she turns off is not called the newest", async () => {
  let groups: () => Reply = () => hotspots(GROUPS);
  const { comeBack, layer, mapSection, user } = await openPage({
    incidents: () => incidents(),
    hotspots: () => groups(),
  });
  await layer(HOTSPOTS).findAllByRole("article");
  const box = mapSection.getByText(/^2 groups of reports are/).closest("[role=status]")!;
  groups = failed;
  comeBack();
  await layer(HOTSPOTS).findByRole("alert");
  await user.click(layer(HOTSPOTS).getByRole("checkbox", { name: "Show groups of reports" }));
  expect(box.textContent).toBe("You turned the groups of reports off, so the map does not show them.");
});

test("groups for another filter that are still in memory are not called the newest", async () => {
  let groups: () => Reply = () => hotspots(GROUPS);
  const { comeBack, layer, main, mapSection, user } = await openPage({
    incidents: () => incidents(),
    hotspots: () => groups(),
  });
  const timeOfDay = main.getByRole("combobox", { name: "Time of day" });
  await layer(HOTSPOTS).findAllByRole("article");
  await user.selectOptions(timeOfDay, "night");
  await layer(HOTSPOTS).findAllByRole("article");
  groups = failed;
  comeBack();
  await layer(HOTSPOTS).findByRole("alert");
  groups = () => new Promise(() => {});
  await user.selectOptions(timeOfDay, "");
  await waitFor(() => expect(layer(HOTSPOTS).queryByRole("alert")).toBeNull());
  expect(layer(HOTSPOTS).getAllByRole("article")).toHaveLength(2);
  expect(mapSection.getByText(/^2 groups of reports are/).closest("[role=status]")!.textContent).toMatch(/^2 groups/);
});

test("beside the map she reads what still loads, and then how many groups came", async () => {
  let answer!: (reply: object) => void;
  const { layer, loadingMessages, mapSection, user } = await openPage({
    ...MANY_REPORTS,
    hotspots: () => new Promise((resolve) => (answer = resolve)),
  });
  expect(await mapSection.findByText("Still loading: groups of reports. Not on the map yet.")).toBeDefined();
  expect(loadingMessages()).toHaveLength(1);
  await act(async () => answer(hotspots(GROUPS)));
  const came = await mapSection.findByText(/^2 groups of reports are on the map/);
  expect(came.closest("[role=status]")!.textContent).toContain(PATTERN);
  expect(loadingMessages()).toEqual([]);
  await user.click(layer(HOTSPOTS).getByRole("checkbox", { name: "Show groups of reports" }));
  expect(mapSection.getByText("You turned the groups of reports off, so the map does not show them.")).toBeDefined();
});

test.each([
  ["1 group of reports is", "It", GROUPS.slice(0, 1)],
  ["2 groups of reports are", "They", GROUPS],
])("“%s on the map” also says how to find what is outside the view", async (start, they, groups) => {
  const { layer, mapSection } = await openPage({ ...MANY_REPORTS, hotspots: () => hotspots(groups) });
  const words = await mapSection.findByText(new RegExp(`^${start} on the map`));
  expect(words.textContent).toBe(
    `${start} on the map, marked with a letter. ${they} can be outside the part you see. ` +
      `“Show on the map” in the list takes you there. ${PATTERN}`,
  );
  expect(layer(HOTSPOTS).getAllByRole("button", { name: /^Show on the map: Group/ })).toHaveLength(groups.length);
});

// The box has room for one line about the other layers above the words about groups. With more, the map would move.
test("next to the words about groups, the words about a layer that is not there are short", async () => {
  let answer!: (reply: object) => void;
  const { layer, mapSection, user } = await openPage({
    ...MANY_REPORTS,
    layers: () => new Promise((resolve) => (answer = resolve)),
  });
  const box = (await mapSection.findByText(/^2 groups of reports are on the map/)).closest("[role=status]")!;
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  expect(box.firstElementChild!.textContent).toBe("Still loading: walkways.");
  await act(async () => answer(failed()));
  await layer("Walkways").findByRole("alert");
  expect(box.parentElement!.firstElementChild!.textContent).toBe("Did not load: walkways.");
  expect(box.textContent).toContain(PATTERN);
});

test("a filter gives one message about loading, and then one about the groups", async () => {
  let gate = Promise.resolve();
  const { layer, loadingMessages, main, mapSection, user } = await openPage({
    incidents: () => gate.then(() => incidents()),
    hotspots: () => gate.then(() => hotspots(GROUPS)),
  });
  const came = /^2 groups of reports are on the map/;
  await mapSection.findByText(came);
  let open!: () => void;
  gate = new Promise((resolve) => (open = resolve));
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "night");
  expect(loadingMessages()).toEqual(["Still loading: reports, groups of reports. Not on the map yet."]);
  expect(layer("Reports").getByText("Loading the reports.")).toBeDefined();
  expect(layer(HOTSPOTS).getByText("Loading the groups of reports.")).toBeDefined();
  await act(async () => open());
  expect(await mapSection.findByText(came)).toBeDefined();
  expect(loadingMessages()).toEqual([]);
});

test("no group is not an all-clear beside the map either", async () => {
  const { mapSection } = await openPage({ incidents: () => incidents() });
  expect(await mapSection.findByText("The map shows no group of reports. The list says why.")).toBeDefined();
});

test("reports that she turned off are not an empty map", async () => {
  const { layer, main, onMap, user } = await openPage(MANY_REPORTS);
  await onMap.findByRole("button", { name: /^2 reports/ });
  await user.click(layer("Reports").getByRole("checkbox", { name: "Show reports" }));
  expect(onMap.queryByRole("button", { name: /^\d reports?/ })).toBeNull();
  expect(main.getByText("You turned the reports off, so the map does not show them.")).toBeDefined();
  expect(layer("Reports").queryByRole("list")).toBeNull();
});

test("a server that is too busy to look for groups is not “no groups”", async () => {
  let busy = true;
  const { layer, main, mapSection, onMap, user } = await openPage({
    ...MANY_REPORTS,
    hotspots: () => (busy ? failure(503, "too_busy", "The API is too busy.") : hotspots(GROUPS)),
  });
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "night");
  const alert = await layer(HOTSPOTS).findByRole("alert");
  expect(alert.textContent).toContain("The groups of reports did not load");
  expect(alert.textContent).toContain("The API is too busy.");
  expect(mapSection.getByText("Not on the map, because it did not load: groups of reports.")).toBeDefined();
  expect(onMap.getByRole("button", { name: /^2 reports/ })).toBeDefined();
  expect(onMap.getByRole("button", { name: "City Hospital, Hospital" })).toBeDefined();

  busy = false;
  await user.click(layer(HOTSPOTS).getByRole("button", { name: "Try again" }));
  expect((await onMap.findAllByRole("button", { name: /^Group A/ })).length).toBeGreaterThan(0);
  expect(mapSection.queryByText(/did not load/)).toBeNull();
  expect(main.getByRole<HTMLSelectElement>("combobox", { name: "Time of day" }).value).toBe("night");
});

describe.each<[string, (keyof Answers)[], string, string]>([
  ["The reports did not load", ["incidents"], "What the map shows", "The API counts the reports."],
  ["The groups of reports did not load", ["hotspots"], HOTSPOTS, "The API found something."],
  ["The reports and groups of reports did not load", ["incidents", "hotspots"], "What the map shows", "The API found something."],
  ["The summary did not load", ["area-summary"], "Within 1 km of the point you pressed", "The API found 2 medical places."],
])("%s", (title, broken, name, found) => {
  test.each(WAYS_TO_LOAD_AGAIN)("the focus goes to the heading above it when %s", async (_, loadAgain) => {
    let answer = (reply: object, what: keyof Answers): Reply => (broken.includes(what) ? failed() : reply);
    const { main, pressMap } = await openPage({
      incidents: () => answer(incidents(), "incidents"),
      hotspots: () => answer(hotspots(GROUPS), "hotspots"),
      "area-summary": () => answer(SUMMARY, "area-summary"),
    });
    pressMap();
    const alert = (await main.findByText(title)).closest<HTMLElement>("[role=alert]")!;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    answer = (reply) => gate.then(() => reply);
    await loadAgain(within(alert.parentElement!).getByRole("button", { name: "Try again" }));
    const heading = main.getByRole("heading", { name });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(alert.isConnected).toBe(false);
    await act(async () => open());
    await main.findAllByText(found);
    expect(document.activeElement).toBe(heading);
  });
});

// Filters

test("the filters change what the page asks for, for the reports and for the groups", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-05T17:00:00Z") });
  onTestFinished(() => void vi.useRealTimers());
  const { asked, main, user } = await openPage(MANY_REPORTS);
  expect(asked("incidents")).toEqual(["/api/map/incidents"]);
  expect(asked("hotspots")).toEqual(["/api/map/hotspots"]);

  await user.selectOptions(main.getByRole("combobox", { name: "Type of report" }), "Poor lighting");
  await user.selectOptions(main.getByRole("combobox", { name: "From" }), "January 2026");
  await user.selectOptions(main.getByRole("combobox", { name: "To" }), "March 2026");
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "evening");
  const query = "?category=poor_lighting&date_from=2026-01-01&date_to=2026-03-01&time_band=evening";
  await waitFor(() => expect(asked("incidents").at(-1)).toBe(`/api/map/incidents${query}`));
  expect(asked("hotspots").at(-1)).toBe(`/api/map/hotspots${query}`);
  expect(asked("facilities")).toHaveLength(1);

  const before = asked("incidents").length;
  await user.click(main.getByRole("button", { name: "Clear the filters" }));
  expect(main.getByRole<HTMLSelectElement>("combobox", { name: "From" }).value).toBe("");
  await waitFor(() => expect(asked("incidents").slice(before)).toEqual(["/api/map/incidents"]));
});

test("she cannot choose months that end before they start", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T03:00:00Z") }); // the new year began in Leeds
  onTestFinished(() => void vi.useRealTimers());
  const { main, user } = await openPage();
  const from = main.getByRole("combobox", { name: "From" });
  const to = main.getByRole("combobox", { name: "To" });
  const option = (select: HTMLElement, name: string) => within(select).getByRole<HTMLOptionElement>("option", { name });
  const months = within(from).getAllByRole("option").map((one) => one.textContent);
  expect(months.slice(0, 3)).toEqual(["Any month", "January 2027", "December 2026"]);
  await user.selectOptions(from, "October 2026");
  expect(option(to, "September 2026").disabled).toBe(true);
  expect(option(to, "October 2026").disabled).toBe(false);
  await user.selectOptions(to, "November 2026");
  expect(option(from, "December 2026").disabled).toBe(true);
  expect(option(from, "November 2026").disabled).toBe(false);
});

// The map and the list

test("the list has the same as the map, in the same order of layers", async () => {
  const { layer, legend, main, onMap, openLists, user } = await openPage(MANY_REPORTS);
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  await layer("Lighting").findByText("The API says how much lighting is mapped.");
  await openLists();
  const names = main.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
  expect(names.filter((name) => LAYERS.includes(name))).toEqual(LAYERS);

  // Squares
  const squares = layer("Reports").getAllByRole("article");
  expect(squares).toHaveLength(2);
  expect(onMap.getAllByRole("button", { name: /^\d reports? in a square/ })).toHaveLength(2);
  expect(squares[0]!.textContent).toMatch(/2 reports in a square about \d+ m from City Hospital/);
  for (const words of ["Poor lighting", "November 2026", "evening", "Verified", "Something broken", "August 2026"])
    expect(squares[0]!.textContent).toContain(words);

  // Groups
  const groups = layer(HOTSPOTS).getAllByRole("article");
  expect(groups).toHaveLength(2);
  expect(onMap.getAllByRole("button", { name: /^Group A/ }).length).toBeGreaterThan(0);
  expect(onMap.getAllByRole("button", { name: /^Group B/ }).length).toBeGreaterThan(0);
  expect(groups[0]!.textContent).toContain(GROUP_A);
  expect(groups[0]!.textContent).toContain("Poor lighting (20)");
  expect(groups[1]!.textContent).toContain("Group B, about 300 m from City Hospital: 12 reports, October 2026");

  // Places
  const places = layer("Public places").getAllByRole("listitem").map((item) => item.textContent);
  for (const [name, type] of [["City Hospital", "Hospital"], ["Tehkal Police Station", "Police"]] as const) {
    expect(onMap.getByRole("button", { name: `${name}, ${type}` })).toBeDefined();
    expect(places.some((text) => text.includes(name))).toBe(true);
  }
  expect(places.some((text) => text.includes("Hospital (no name on the map)"))).toBe(true);

  // Streets: a walkway, none, and not mapped are three different things, also in the list and under the map.
  for (const [name, words] of [
    ["Walkways", ["Mapped with a walkway", "Mapped without a walkway", "Not mapped, so it may have a walkway or not"]],
    ["Lighting", ["Mapped as lit", "Mapped as not lit", "Not mapped, so it may be lit or not"]],
  ] as const)
    for (const text of words) {
      expect(layer(name).getAllByText(text, { exact: false }).length).toBeGreaterThan(0);
      expect(legend()).toContain(text);
    }
});

test("a press on a square shows its reports and asks nothing about the area", async () => {
  const { chosen, onMap, questions } = await openPage(MANY_REPORTS);
  const square = await onMap.findByRole("button", { name: /^2 reports in a square/ });
  fireEvent.click(square);
  expect(square.getAttribute("aria-pressed")).toBe("true");
  expect(chosen().textContent).toMatch(/Poor lighting.*November 2026.*evening.*Verified/);
  expect(chosen().textContent).toMatch(/Something broken.*August 2026.*night.*Unverified/);
  fireEvent.click(onMap.getByRole("button", { name: "Tehkal Police Station, Police" }));
  expect(square.getAttribute("aria-pressed")).toBe("false");
  expect(chosen().textContent).toContain("Tehkal Police Station");
  expect(questions()).toEqual([]);
});

test("a group has its place, its number, its dates and the sentence about patterns wherever it is shown", async () => {
  const { chosen, layer, legend, map, mapSection, onMap, questions } = await openPage(MANY_REPORTS);
  const shapes = await onMap.findAllByRole("button", { name: GROUP_A });
  expect(shapes).toHaveLength(2); // the circle and its letter
  // A press between two dashes of a line goes through it to the map.
  expect(shapes.filter((shape) => shape.hasAttribute("stroke-dasharray"))).toEqual([]);
  expect(map.textContent).toContain("22 reports, Jan 2026 to Nov 2026"); // without a press
  expect(map.textContent).toContain("12 reports, Oct 2026");
  expect(legend()).toContain("Group of reports");
  expect(mapSection.getAllByText(PATTERN).length).toBeGreaterThan(0);
  expect(layer(HOTSPOTS).getByText(PATTERN)).toBeDefined();
  for (const shape of shapes) {
    fireEvent.click(shape);
    expect(chosen().textContent).toContain(GROUP_A);
    expect(chosen().textContent).toContain(PATTERN);
  }
  expect(questions()).toEqual([]);
});

test("the answer to a press is directly under the map, above its notes", async () => {
  const { chosen, main, map, onMap } = await openPage(MANY_REPORTS);
  fireEvent.click((await onMap.findAllByRole("button", { name: /^Group A/ }))[0]!);
  expect(map.compareDocumentPosition(chosen())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const notes = main.getByRole("link", { name: /OpenStreetMap contributors/ });
  expect(chosen().compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("what she turns off is no longer the chosen thing", async () => {
  const { chosen, layer, onMap, user } = await openPage(MANY_REPORTS);
  await onMap.findByRole("button", { name: /^2 reports/ });
  for (const [thing, name, tick] of [
    [/^2 reports/, "Reports", "Show reports"],
    [/^Group A/, HOTSPOTS, "Show groups of reports"],
    ["Tehkal Police Station, Police", "Public places", /^Police/],
  ] as const) {
    fireEvent.click((await onMap.findAllByRole("button", { name: thing }))[0]!);
    expect(chosen().textContent).not.toBe("");
    await user.click(layer(name).getByRole("checkbox", { name: tick }));
    expect(chosen().textContent).toBe("");
  }
});

test("a change of the filters forgets what was chosen in the old reports", async () => {
  const { chosen, main, onMap, user } = await openPage(MANY_REPORTS);
  fireEvent.click(await onMap.findByRole("button", { name: /^2 reports/ }));
  expect(chosen().textContent).not.toBe("");
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "night");
  expect(chosen().textContent).toBe("");
});

test("when the reports load again, the chosen square and the chosen group are those of now", async () => {
  let reports = REPORTS.slice(0, 2);
  let clusters = GROUPS;
  const { chosen, comeBack, onMap } = await openPage({
    incidents: () => incidents(reports),
    hotspots: () => hotspots(clusters),
  });
  fireEvent.click((await onMap.findAllByRole("button", { name: /^1 report in a square about 400 m/ }))[0]!);
  expect(chosen().textContent).toMatch(/^1 report in/);
  reports = REPORTS;
  comeBack();
  const square = await onMap.findByRole("button", { name: /^2 reports in/ });
  expect(square.getAttribute("aria-pressed")).toBe("true");
  expect(chosen().textContent).toMatch(/^2 reports in.*Something broken/);

  fireEvent.click(onMap.getAllByRole("button", { name: /^Group B/ })[0]!);
  clusters = [{ ...GROUPS[1]!, count: 30 }, GROUPS[0]!]; // now it is the largest, so it has the first letter
  comeBack();
  const group = (await onMap.findAllByRole("button", { name: /^Group A.*: 30 reports/ }))[0]!;
  expect(group.getAttribute("aria-pressed")).toBe("true");
  expect(chosen().textContent).toMatch(/^Group A.*: 30 reports/);
});

test("a chosen square or group that is gone after the reports load again says so", async () => {
  let reports = REPORTS;
  let clusters = GROUPS;
  const { chosen, comeBack, onMap } = await openPage({
    incidents: () => incidents(reports),
    hotspots: () => hotspots(clusters),
  });
  fireEvent.click(await onMap.findByRole("button", { name: /^2 reports in/ }));
  reports = [REPORTS[1]!];
  comeBack();
  await waitFor(() => expect(onMap.queryByRole("button", { name: /^2 reports in/ })).toBeNull());
  expect(chosen().textContent).toBe(
    "The reports loaded again, and now none is in the square that you chose. That does not mean lower risk.",
  );
  fireEvent.click(onMap.getAllByRole("button", { name: /^Group A/ })[0]!);
  expect(chosen().textContent).toMatch(/^Group A/);
  clusters = [GROUPS[1]!];
  comeBack();
  await waitFor(() => expect(onMap.queryByRole("button", { name: /^Group B/ })).toBeNull());
  expect(chosen().textContent).toBe(
    "The reports loaded again, and the group that you chose has changed or is gone. That does not mean lower risk.",
  );
  expect(onMap.queryAllByRole("button", { pressed: true })).toEqual([]);
});

test("with a filter on, the words about a square that is gone speak only of reports that match it", async () => {
  let reports = REPORTS;
  const { chosen, comeBack, main, onMap, user } = await openPage({ incidents: () => incidents(reports) });
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "evening");
  fireEvent.click(await onMap.findByRole("button", { name: /^2 reports in/ }));
  reports = [REPORTS[1]!]; // a report from the morning can still be in the square
  comeBack();
  await waitFor(() => expect(onMap.queryByRole("button", { name: /^2 reports in/ })).toBeNull());
  expect(chosen().textContent).toBe(
    "The reports loaded again, and now none that matches your filters is in the square that you chose. " +
      "That does not mean lower risk.",
  );
});

test("a square says where it is also when the places load after the reports", async () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const opening = openPage({ ...MANY_REPORTS, facilities: () => gate.then(() => FACILITIES) });
  const early = await screen.findAllByText(/^2 reports in a square at latitude/, undefined, { timeout: 5000 });
  expect(early.length).toBeGreaterThan(0);
  await screen.findByRole("button", { name: /^2 reports in a square at latitude/ }, { timeout: 5000 });
  await act(async () => open());
  const { layer, onMap } = await opening;
  expect(onMap.getByRole("button", { name: /^2 reports in a square about 400 m from City Hospital/ })).toBeDefined();
  expect(layer("Reports").getByText(/^2 reports in a square about 400 m from City Hospital/)).toBeDefined();
});

test("“Show on the map” in the list marks the same thing on the map", async () => {
  const { chosen, layer, onMap, openLists, user } = await openPage(MANY_REPORTS);
  await onMap.findByRole("button", { name: /^2 reports/ });
  await openLists();
  await user.click(layer("Reports").getAllByRole("button", { name: /^Show on the map/ })[0]!);
  expect(onMap.getByRole("button", { name: /^2 reports/ }).getAttribute("aria-pressed")).toBe("true");
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  await user.click(layer("Public places").getByRole("button", { name: "Show on the map: Tehkal Police Station" }));
  expect(chosen().textContent).toContain("Tehkal Police Station");
});

test("“Show on the map” moves the map to a thing that is out of view", async () => {
  const names = { id: "far", name: "Far Hospital", label: "Far Hospital" };
  const far = { ...FACILITIES.facilities[0]!, ...names, lat: 53.85, lon: -1.45 };
  const { layer, main, openLists, questions, user } = await openPage({
    facilities: () => ({ ...FACILITIES, facilities: [...FACILITIES.facilities, far] }),
  });
  const middle = async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 500))); // the map slides
    const before = questions().length;
    await user.click(main.getByRole("button", { name: "Use the middle of the map" }));
    await waitFor(() => expect(questions()).toHaveLength(before + 1));
    return questions().at(-1).point;
  };
  await openLists();
  expect((await middle()).lon).toBeCloseTo(-1.565, 3);
  await user.click(layer("Public places").getByRole("button", { name: "Show on the map: Far Hospital" }));
  const place = await middle();
  // The map is about 0.04 by 0.07 degrees large here.
  expect(Math.abs(place.lat - far.lat)).toBeLessThan(0.02);
  expect(Math.abs(place.lon - far.lon)).toBeLessThan(0.035);

  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  await user.click(await layer("Lighting").findByRole("button", { name: /^Show on the map: Mapped as lit/ }));
  const street = await middle();
  expect([street.lat, street.lon]).toEqual([53.8045, -1.544]);
});

test("with large text, “Show on the map” leaves room for the larger zoom buttons", async () => {
  const move = vi.spyOn(LeafletMap.prototype, "panInside");
  largeText();
  const { layer, user } = await openPage(MANY_REPORTS);
  await user.click((await layer(HOTSPOTS).findAllByRole("button", { name: /^Show on the map: Group/ }))[0]!);
  expect(move.mock.lastCall![1]).toEqual(roomForSign());
});

test("a place without a name, or with the name of another one, says where it is", async () => {
  const { chosen, layer, onMap, openLists, user } = await openPage({
    facilities: () => ({
      ...FACILITIES,
      facilities: [
        ...FACILITIES.facilities,
        { ...FACILITIES.facilities[2]!, id: "other", lat: 53.8, lon: -1.555 }, // a second Tehkal Police Station
      ],
    }),
  });
  await openLists();
  const places = layer("Public places");
  const entry = (name: string | RegExp) =>
    places.getAllByRole("button", { name }).map((button) => button.closest("li")!.textContent.split("Show on")[0]);
  const nameless = "Hospital (no name on the map), about 1.3 km from Tehkal Police Station";
  expect(entry(/^Show on the map: Hospital \(no name/)).toEqual([nameless]);
  expect(entry(/^Show on the map: Tehkal Police Station, about/)).toEqual([
    "Tehkal Police Station, about 800 m from City Hospital",
    "Tehkal Police Station, about 300 m from Board Bazaar Stop",
  ]);
  expect(entry("Show on the map: City Hospital")).toEqual(["City Hospital"]);
  await user.click(places.getByRole("button", { name: `Show on the map: ${nameless}` }));
  expect(chosen().textContent).toContain(nameless);
  fireEvent.click(onMap.getByRole("button", { name: "City Hospital, Hospital" }));
  expect(chosen().textContent).not.toContain("about");
});

test("a place has its local, its English and its Urdu name", async () => {
  const names = { name: "ښار روغتون", name_en: "Town Hospital", name_ur: "ٹاؤن ہسپتال", label: "Town Hospital" };
  const { chosen, layer, onMap, openLists } = await openPage({
    facilities: () => ({ ...FACILITIES, facilities: [{ ...FACILITIES.facilities[0]!, ...names }] }),
  });
  await openLists();
  fireEvent.click(onMap.getByRole("button", { name: "Town Hospital, Hospital" }));
  for (const text of [layer("Public places").getByRole("listitem").textContent, chosen().textContent])
    expect(text).toContain("ښار روغتون (Town Hospital)ٹاؤن ہسپتال");
  expect(chosen().querySelector("[lang=ur]")!.textContent).toBe("ٹاؤن ہسپتال");
});

test("at the legend she reads which places the map leaves out", async () => {
  const { layer, main, user } = await openPage();
  const mapSection = within(main.getByRole("region", { name: "Map" }));
  const tick = (name: RegExp) => user.click(layer("Public places").getByRole("checkbox", { name }));
  expect(mapSection.getByText("Transport stops are not shown. Turn them on in the list.")).toBeDefined();
  await tick(/^Transport stop/);
  expect(mapSection.queryByText(/not shown/)).toBeNull();
  await tick(/^Police/);
  await tick(/^Hospital/);
  await tick(/^Clinic/);
  const three = "Hospitals, clinics and police stations are not shown. Turn them on in the list.";
  expect(mapSection.getByText(three)).toBeDefined();
  for (const name of [/^Pharmacy/, /^Fire station/, /^Transport stop/]) await tick(name);
  expect(mapSection.getByText("Public places are not shown. Turn them on in the list.")).toBeDefined();
});

test("transport stops are left out until she ticks them", async () => {
  const { layer, legend, onMap, openLists, user } = await openPage();
  const places = layer("Public places");
  const stops = places.getByRole<HTMLInputElement>("checkbox", { name: /^Transport stop/ });
  expect(stops.checked).toBe(false);
  expect(places.getByRole<HTMLInputElement>("checkbox", { name: /^Hospital/ }).checked).toBe(true);
  expect(onMap.queryByRole("button", { name: "Board Bazaar Stop, Transport stop" })).toBeNull();
  expect(legend()).not.toContain("Transport stop");
  await user.click(stops);
  await openLists();
  expect(onMap.getByRole("button", { name: "Board Bazaar Stop, Transport stop" })).toBeDefined();
  expect(places.getByText("Board Bazaar Stop")).toBeDefined();
  expect(legend()).toContain("Transport stop");
});

test("walkways and lighting load when she turns them on, and say how much is mapped", async () => {
  const { asked, chosen, layer, legend, onMap, questions, user } = await openPage();
  expect(asked("layers")).toEqual([]);
  expect(legend()).not.toContain("walkway");
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  expect(await layer("Lighting").findByText("The API says how much lighting is mapped.")).toBeDefined();
  expect(layer("Lighting").getByText(/under 1%/)).toBeDefined();
  expect(legend()).not.toContain("walkway");

  const lit = onMap.getAllByRole("img", { name: "Mapped as lit" });
  expect(onMap.queryByRole("img", { name: /walkway/ })).toBeNull();
  fireEvent.click(lit[0]!);
  expect(chosen().textContent).toContain("Mapped as lit");
  expect(chosen().textContent).toContain("Not mapped, so it may have a walkway or not");
  expect(questions()).toEqual([]);

  // So few are mapped that she would not find them on the map by herself.
  await user.click(layer("Lighting").getAllByRole("button", { name: /^Show on the map: Mapped as not lit/ })[0]!);
  expect(chosen().textContent).toContain("Mapped as not lit");
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  expect(onMap.getAllByRole("img", { name: "Mapped without a walkway" }).length).toBeGreaterThan(0);
  expect(asked("layers")).toHaveLength(1);
});

test("streets that did not load are not streets without a walkway", async () => {
  const { layer, legend, mapSection, user } = await openPage({ layers: failed });
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  expect((await layer("Walkways").findByRole("alert")).textContent).toContain("The walkways did not load");
  expect(layer("Walkways").queryByText(/Not mapped|Mapped without/)).toBeNull();
  expect(mapSection.getByText("Not on the map, because it did not load: walkways.")).toBeDefined();
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  expect(mapSection.getByText("Not on the map, because it did not load: walkways, lighting.")).toBeDefined();
  expect(legend()).not.toMatch(/mapped/i);
});

test("the legend explains streets only when their lines are on the map", async () => {
  let answer!: (reply: object) => void;
  const { layer, legend, loadingMessages, user } = await openPage({
    layers: () => new Promise((resolve) => (answer = resolve)),
  });
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  expect(loadingMessages()).toEqual([expect.stringContaining("Still loading: lighting. Not on the map yet.")]);
  expect(layer("Lighting").getByText("Loading the lighting.")).toBeDefined();
  expect(legend()).not.toMatch(/mapped/i);
  await act(async () => answer(STREETS));
  await waitFor(() => expect(legend()).toContain("Not mapped, so it may be lit or not"));
  expect(loadingMessages()).toEqual([]);
});

test("no mapped street is not “less than 1 km”", async () => {
  const { layer, user } = await openPage({ layers: () => ({ ...STREETS, features: [STREETS.features[2]!] }) });
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  expect(await layer("Lighting").findByText("Mapped as lit: less than 1 km")).toBeDefined();
  expect(layer("Lighting").getByText("Mapped as not lit: none is mapped")).toBeDefined();
});

// The summary of an area

test("a press on the map asks about that point, and the point goes nowhere else", async () => {
  const { fetchMock, main, map, onMap, pressMap, questions, router, user } = await openPage();
  pressMap();
  expect(await main.findByText("The API found 2 medical places.")).toBeDefined();
  expect(questions()).toEqual([{ point: { lat: expect.any(Number), lon: expect.any(Number) }, radius_m: 1000 }]);
  expect(onMap.getByRole("img", { name: "The point you pressed" })).toBeDefined();

  const { lat, lon } = questions()[0].point;
  for (const [url] of fetchMock.mock.calls) {
    expect(String(url)).not.toContain(String(lat));
    expect(String(url)).not.toContain(String(lon));
  }
  expect(router.state.location).toMatchObject({ pathname: "/app/map", search: "", hash: "" });
  expect(localStorage.length + sessionStorage.length).toBe(0);

  // The line under the map leads to the answer, which can be below the screen of a phone.
  await user.click(main.getByRole("button", { name: "Go to the summary" }));
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Within 1 km of the point you pressed" }));

  // After she leaves the page, the same press asks again, because nothing was kept.
  await act(() => router.navigate("/app/help"));
  await screen.findByRole("heading", { level: 1, name: "Nearby Help" });
  await act(() => router.navigate("/app/map"));
  const again = await screen.findByRole("region", { name: "Safety map of Leeds" });
  expect(again).not.toBe(map);
  expect(screen.queryByText("The API found 2 medical places.")).toBeNull();
  expect(questions()).toHaveLength(1);
  fireEvent.click(again, { clientX: 200, clientY: 150 });
  await screen.findByText("The API found 2 medical places.");
  expect(questions()).toHaveLength(2);
});

test("the summary shows every answer with its reason, and “Not available” is no number", async () => {
  const { main, pressMap, user } = await openPage();
  pressMap();
  await main.findByText("The API found 2 medical places.");
  const summary = within(main.getByRole("list", { name: "Summary of the area" }));
  const answers = summary.getAllByRole("listitem");
  expect(answers.map((answer) => within(answer).getByRole("heading").textContent)).toEqual([
    "Community reports",
    "Medical places",
    "Walkways",
  ]);
  expect(answers[0]!.textContent).toContain("Not available");
  expect(answers[0]!.textContent).toContain("The API found no reports here.");
  expect(answers[0]!.textContent).not.toMatch(/\d/);
  await user.click(within(answers[1]!).getByRole("button", { name: /Why am I seeing this/ }));
  const dialog = within(screen.getByRole("dialog", { name: "Medical places" }));
  expect(dialog.getByText("The API says why medical is here.")).toBeDefined();
  expect(dialog.getByText("The API explains medical.")).toBeDefined();
});

test("an old or a late summary is never under the name of the next place", async () => {
  const replies: ((reply: object) => void)[] = [];
  const { main, pressMap, user } = await openPage({
    "area-summary": () => new Promise((resolve) => replies.push(resolve)),
  });
  const about = (what: string) => SUMMARY.map((indicator) => ({ ...indicator, plain: `The API knows ${what}.` }));
  pressMap();
  await waitFor(() => expect(replies).toHaveLength(1));
  await user.type(main.getByRole("combobox", { name: /Search for a place/ }), "saddar");
  await user.click(await main.findByRole("option", { name: /^Saddar/ }));
  await waitFor(() => expect(replies).toHaveLength(2));
  await act(async () => replies[0]!(about("the first place")));
  expect(main.queryByText("The API knows the first place.")).toBeNull();
  await act(async () => replies[1]!(about("Saddar")));
  expect((await main.findAllByText("The API knows Saddar.")).length).toBeGreaterThan(0);

  pressMap();
  expect(main.getByRole("heading", { name: "Within 1 km of the point you pressed" })).toBeDefined();
  expect(main.queryByText("The API knows Saddar.")).toBeNull();
  expect(main.getByText("Loading the summary")).toBeDefined();
});

test("while a filter is on, the summary says that it counts all reports", async () => {
  const { main, pressMap, user } = await openPage(MANY_REPORTS);
  const note = "The filters do not change this summary. It counts all public reports.";
  pressMap();
  await main.findByText("The API found 2 medical places.");
  expect(main.queryByText(note)).toBeNull();
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "night");
  expect(main.getByText(note)).toBeDefined();
  await user.click(main.getByRole("button", { name: "Clear the filters" }));
  expect(main.queryByText(note)).toBeNull();
});

test("without a mouse: a place by its name, or the middle of the map", async () => {
  const { main, map, onMap, questions, user } = await openPage();
  await user.type(main.getByRole("combobox", { name: /Search for a place/ }), "saddar");
  await user.click(await main.findByRole("option", { name: /^Saddar/ }));
  expect(await main.findByRole("heading", { name: "Within 1 km of Saddar" })).toBeDefined();
  expect(questions()).toEqual([{ point: { lat: 53.802, lon: -1.51 }, radius_m: 1000 }]);
  expect(onMap.getByRole("img", { name: "Saddar" })).toBeDefined();

  act(() => map.focus());
  fireEvent.keyDown(map, { keyCode: 39 }); // the right arrow
  await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
  await user.click(main.getByRole("button", { name: "Use the middle of the map" }));
  expect(await main.findByRole("heading", { name: "Within 1 km of the middle of the map" })).toBeDefined();
  await waitFor(() => expect(questions()).toHaveLength(2));
  expect(questions()[1].point.lon).toBeGreaterThan(-1.51);
  // The old name would not belong to the new place.
  expect(main.getByRole<HTMLInputElement>("combobox", { name: /Search for a place/ }).value).toBe("");

  await user.click(main.getByRole("button", { name: "Remove this place" }));
  expect(main.queryByRole("heading", { name: /^Within/ })).toBeNull();
  expect(onMap.queryByRole("img", { name: "The middle of the map" })).toBeNull();
  expect(document.activeElement).toBe(main.getByRole("heading", { name: "Look at one place" }));
});

test("a summary that did not load says so and keeps the place", async () => {
  let works = false;
  const { main, onMap, pressMap, user } = await openPage({ "area-summary": () => (works ? SUMMARY : failed()) });
  pressMap();
  expect((await main.findByRole("alert")).textContent).toContain("The server has a problem.");
  expect(onMap.getByRole("img", { name: "The point you pressed" })).toBeDefined();
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  expect(await main.findByText("The API found 2 medical places.")).toBeDefined();
});

test("the text of the search field goes away when she chooses her place in another way", async () => {
  const { main, pressMap, user } = await openPage();
  const field = main.getByRole<HTMLInputElement>("combobox", { name: /Search for a place/ });
  await user.type(field, "sad");
  pressMap();
  expect(field.value).toBe("");
  await user.type(field, "gul");
  await user.click(main.getByRole("button", { name: "Remove this place" }));
  expect(field.value).toBe("");
});

// The whole page

test("a letter in the search field does not draw the map and the lists again", async () => {
  const { main, onMap, openLists, user } = await openPage(MANY_REPORTS);
  await onMap.findByRole("button", { name: /^2 reports/ });
  await openLists();
  const measured = vi.spyOn(Math, "hypot"); // each square, group and street in words needs a distance
  await user.type(main.getByRole("combobox", { name: /Search for a place/ }), "sad");
  expect(main.getByRole<HTMLInputElement>("combobox", { name: /Search for a place/ }).value).toBe("sad");
  expect(measured).not.toHaveBeenCalled();
});

test("the end of the session leaves her filters, her text and her place as they were", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { fetchMock, main, map, setMe, user } = await openPage(MANY_REPORTS, "signed-in");
  await user.selectOptions(main.getByRole("combobox", { name: "Time of day" }), "night");
  await user.type(main.getByRole("combobox", { name: /Search for a place/ }), "saddar");
  await user.click(await main.findByRole("option", { name: /^Saddar/ }));
  await main.findByText("The API found 2 medical places.");

  // Another request finds that the session is over. Later, the check who is signed in fails.
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}));
  setMe("offline");
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 120_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1));

  expect(main.getByRole<HTMLSelectElement>("combobox", { name: "Time of day" }).value).toBe("night");
  expect(main.getByRole<HTMLInputElement>("combobox", { name: /Search for a place/ }).value).toBe("Saddar");
  expect(main.getByRole("region", { name: "Safety map of Leeds" })).toBe(map);
  expect(main.getByText("The API found 2 medical places.")).toBeDefined();
});

test("the page judges no place, with everything turned on", async () => {
  const { layer, main, pressMap, user } = await openPage(MANY_REPORTS);
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  await user.click(layer("Lighting").getByRole("checkbox", { name: "Show lighting" }));
  await layer("Lighting").findByText("The API says how much lighting is mapped.");
  pressMap();
  await main.findByText("The API found 2 medical places.");
  const words = screen.getByRole("main").textContent.replaceAll(PATTERN, "").replaceAll("Safety Map", "");
  expect(words).not.toMatch(/\b(un)?safe(st|r)?\b|danger|risky|guarantee|coming in this build/i);
});

// Past road collisions, clusters and the room for the map

const COLLISIONS = {
  lat: [53.815, 53.815, 53.8151, 53.8151, 53.83],
  lon: [-1.565, -1.5651, -1.565, -1.5651, -1.55],
  year: [2021, 2022, 2023, 2024, 2025],
  severity: [1, 2, 3, 3, 2],
  years: [2021, 2022, 2023, 2024, 2025],
  note: "The API says that this is about traffic.",
  evidence: SUMMARY[0]!.evidence,
};

test("past collisions are off at first, are asked for once, and are never mixed with reports", async () => {
  const { asked, layer, legend, main, onMap, user } = await openPage({ collisions: () => COLLISIONS });
  expect(asked("collisions")).toEqual([]);
  await user.click(main.getByRole("button", { name: "Past road collisions" }));
  const group = await onMap.findByRole("button", { name: /^4 past road collisions: 1 fatal, 1 serious, 2 slight/ });
  expect(group.textContent).toBe("4");
  expect(legend()).toContain("Fatal collision");
  const collisions = layer("Past road collisions");
  expect(collisions.getByText("The API says that this is about traffic.")).toBeDefined();
  expect(collisions.getByText("5 collisions match and are on the map.")).toBeDefined();
  expect(layer("Reports").queryByText(/collision/i)).toBeNull();

  await user.selectOptions(collisions.getByRole("combobox", { name: "Year" }), "2025");
  expect(collisions.getByText("1 collisions match and are on the map.")).toBeDefined();
  expect(onMap.queryByRole("button", { name: /past road collisions/ })).toBeNull();
  await user.click(collisions.getByRole("checkbox", { name: "Serious" }));
  expect(collisions.getByText("0 collisions match and are on the map.")).toBeDefined();
  expect(asked("collisions")).toHaveLength(1);
});

test("places that are close together become one sign, and a press comes closer", async () => {
  const stop = FACILITIES.facilities[0]!;
  const many = Array.from({ length: 6 }, (_, n) => ({ ...stop, id: `near-${n}`, lat: 53.815 + n / 100_000, lon: -1.565 }));
  const zoom = vi.spyOn(LeafletMap.prototype, "setView");
  const { onMap } = await openPage({ facilities: () => ({ ...FACILITIES, facilities: many }) });
  const cluster = await onMap.findByRole("button", { name: /^6 places: / });
  zoom.mockClear();
  fireEvent.click(cluster);
  expect(zoom.mock.calls[0]![1]).toBe(15);
});

test("the row over the map and the lists turn the same layers on and off", async () => {
  const { layer, main, user } = await openPage(MANY_REPORTS);
  const chip = (name: string) => main.getByRole("button", { name });
  expect(chip("Reports").getAttribute("aria-pressed")).toBe("true");
  await user.click(chip("Reports"));
  expect(layer("Reports").getByRole<HTMLInputElement>("checkbox", { name: "Show reports" }).checked).toBe(false);
  await user.click(layer("Walkways").getByRole("checkbox", { name: "Show walkways" }));
  expect(chip("Walkways").getAttribute("aria-pressed")).toBe("true");
});

test("the details can be hidden, and the map can fill the window until she presses Escape", async () => {
  const { main, user } = await openPage();
  const details = document.getElementById("map-panel")!;
  await user.click(main.getByRole("button", { name: "Hide details" }));
  expect(details.className).toContain("lg:hidden");
  const full = main.getByRole("button", { name: "Full screen map" });
  await user.click(full);
  expect(full.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined(); // it stays in reach
  await user.keyboard("{Escape}");
  expect(full.getAttribute("aria-pressed")).toBe("false");
});
