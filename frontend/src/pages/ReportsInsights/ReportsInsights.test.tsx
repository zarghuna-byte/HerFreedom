import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import type { components } from "../../services/api-types";
import { renderApp, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";

type Insights = components["schemas"]["Insights"];
type Source = components["schemas"]["DataSource"];
type Evidence = components["schemas"]["Evidence"];

const TITLE = "Reports & Insights";
const NONE_YET = "No local reports yet. That does not mean lower risk.";
const MINIMUM = "SheRoute shows the reports by month when there are at least 30.";
const NO_LICENCE = "SheRoute has not chosen a licence for these reports yet.";
const UK_LABEL = "UK road-collision study. Not about Peshawar and not about harassment.";
const NO_REPORT = "No public report";
const CSV_FILE = "\ufeffcategory,cell_lat,cell_lon,month,time_band,verification\r\n";

const evidence = (note: string, more: Partial<Evidence> = {}): Evidence => ({
  source: "SheRoute community reports",
  collected_on: null,
  coverage: null,
  level: "none",
  note,
  ...more,
});
const REPORTS_NOTE = "Many events are never reported, so few or no reports do not mean lower risk.";
const MONTHS_NOTE = "More reports in a month can also mean that more people used SheRoute.";

const OSM: Source = {
  key: "openstreetmap",
  name: "OpenStreetMap",
  label: null,
  available: true,
  holds: "Our copy of the map of Peshawar has the streets, 232 facilities and 1,706 named places.",
  dates: "Map of 25 December 2026.",
  credit: "© OpenStreetMap contributors",
  licence: "Open Database License (ODbL) 1.0",
  licence_note: null,
  coverage: [
    {
      what: "Walkways",
      evidence: evidence("Known for 14% of the street length.", { coverage: 0.1495, level: "low" }),
    },
    { what: "Facilities", evidence: evidence("Places may be missing and details may be old.") },
  ],
};

const UK: Source = {
  key: "uk_study",
  name: "STATS19 road safety open data",
  label: UK_LABEL,
  available: true,
  holds: "513,748 road collisions in Great Britain.",
  dates: "Collisions from 2021 to 2025. We calculated the results in December 2026.",
  credit: "Contains public sector information licensed under the Open Government Licence v3.0.",
  licence: "Open Government Licence v3.0",
  licence_note: null,
  coverage: [
    {
      what: "Details of each collision",
      evidence: evidence("99.0% of the details used here are filled in.", { coverage: 0.9901, level: "high" }),
    },
  ],
};

type Counts = Pick<Insights, "by_category" | "by_time_band">;

/** The reply of the server for this many public reports. */
function insights(total: number, counts: Counts, months: Insights["by_month"]["months"] = []): Insights {
  const available = total > 0;
  const plain = available ? `${total} public ${total === 1 ? "report" : "reports"}.` : NONE_YET;
  const reports: Source = {
    key: "reports",
    name: "SheRoute community reports",
    label: null,
    available,
    holds: plain,
    dates: available ? "Events from November 2025 to December 2026." : null,
    credit: null,
    licence: null,
    licence_note: NO_LICENCE,
    coverage: [{ what: "Events that people reported", evidence: evidence(REPORTS_NOTE) }],
  };
  return {
    reports: {
      key: "reports",
      label: "Community reports",
      available,
      value: total || null,
      unit: available ? "reports" : null,
      plain,
      why: available
        ? "Counted from the public reports for all of Peshawar, from all months."
        : "There is no public report, so there is nothing to count.",
      evidence: evidence(REPORTS_NOTE),
    },
    ...counts,
    by_month: {
      available: months.length > 0,
      reason:
        months.length > 0
          ? "The present month is not over yet. A month with few or no reports does not mean lower risk."
          : `${available ? `Public reports so far: ${total}.` : NONE_YET} ${MINIMUM}`,
      months,
      this_month: "2026-12",
      evidence: evidence(MONTHS_NOTE),
    },
    sources: [OSM, reports, UK],
  };
}

const EMPTY = insights(0, { by_category: {}, by_time_band: {} });
const FEW = insights(12, {
  by_category: { poor_lighting: 8, street_harassment: 4 },
  by_time_band: { night: 9, evening: 3 },
});
const MANY = insights(
  41,
  {
    by_category: { pedestrian_infrastructure: 20, poor_lighting: 15, other: 6 },
    by_time_band: { night: 21, evening: 12, morning: 5, afternoon: 3 },
  },
  [
    { month: "2026-09", count: 24 },
    { month: "2026-10", count: 0 },
    { month: "2026-11", count: 12 },
    { month: "2026-12", count: 5 },
  ],
);

type Reply = (init: RequestInit) => Response | Promise<Response>;
const ok = (reply: Insights) => () => Response.json(reply);
const csv = () => new Response(CSV_FILE, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
const broken = () =>
  Response.json(
    { detail: { code: "server_error", message: "Something went wrong on our side. Please try again later." } },
    { status: 500 },
  );
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const never = () => new Promise<Response>(() => {});
const wifiPage = () => new Response("<html>Sign in to this Wi-Fi</html>", { headers: { "Content-Type": "text/html" } });

/** Answers for the page and for the file. The replies can be changed later. */
function stubServer(page: Reply, file: Reply = csv) {
  const replies: Record<string, Reply> = { "/api/insights": page, "/api/insights/reports.csv": file };
  const others = stubMe("guest");
  const asked = vi.fn<typeof fetch>(async (url, init) => replies[url as string]!(init!));
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((url, init) => ((url as string) in replies ? asked(url, init) : others(url, init))),
  );
  return {
    asked,
    answerWith: (next: Reply) => (replies["/api/insights"] = next),
    fileIs: (next: Reply) => (replies["/api/insights/reports.csv"] = next),
  };
}

/** A browser that takes files. jsdom has no `createObjectURL`, and it would follow the link. */
function stubSaving() {
  const files: { blob: Blob; name: string; href: string }[] = [];
  let last: Blob;
  const made = vi.fn((blob: Blob) => ((last = blob), "blob:sheroute/1"));
  const given = vi.fn();
  Object.assign(URL, { createObjectURL: made, revokeObjectURL: given });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    files.push({ blob: last, name: this.download, href: this.href });
  });
  onTestFinished(() => {
    click.mockRestore();
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });
  return files;
}

/** She leaves the tab and comes back, so TanStack Query asks again. */
const comeBack = () => act(async () => void fireEvent(window, new Event("visibilitychange")));

async function openPage(reply: Insights, file?: Reply) {
  const server = stubServer(ok(reply), file);
  const app = renderApp("/app/insights");
  await screen.findByRole("region", { name: "What people reported" }, { timeout: 5000 });
  return { ...server, ...app };
}

const main = () => screen.getByRole("main");
const region = (name: string) => within(screen.getByRole("region", { name }));
const figure = (name: string) => within(screen.getByRole("figure", { name }));
/** Words as a reader gets them, without the line breaks of the layout. */
const textOf = (element: Element) => element.textContent!.replace(/\s+/g, " ").trim();
const rowsOf = (table: Element) =>
  [...table.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => textOf(cell)));
/** What a screen reader is told by itself. */
const told = () =>
  [...main().querySelectorAll('[role="status"], [role="alert"]')].map(textOf).filter((words) => words !== "");
const downloadButton = () => screen.getByRole("button", { name: "Download the file" });

// States of the page

test("the page asks one time, for the counts only", async () => {
  const { asked } = await openPage(MANY);
  expect(asked.mock.calls.map(([url]) => url)).toEqual(["/api/insights"]);
  const init = asked.mock.calls[0]![1]!;
  expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
  expect(init.body).toBeUndefined();
});

test.each<[string, Reply, RegExp]>([
  ["loading", never, /^Loading the reports and the data sources$/],
  ["failed", broken, /^Something went wrong on our side\. Please try again later\.$/],
  ["offline", offline, /could not reach SheRoute/],
  ["an answer that is not ours", wifiPage, /did not answer as expected/],
])("when the page is %s, it says so one time and shows no number", async (_, reply, sign) => {
  stubServer(reply);
  renderApp("/app/insights");
  await screen.findByText(sign, {}, { timeout: 5000 });
  expect(screen.getAllByRole("heading", { level: 1 }).map(textOf)).toEqual([TITLE]);
  expect(told()).toHaveLength(1);
  expect(textOf(main())).not.toMatch(/\d/);
  expect(textOf(main())).not.toContain("No local reports yet");
  expect(screen.queryByRole("button", { name: "Download the file" })).toBeNull();
});

test.each(WAYS_TO_LOAD_AGAIN)("the focus is at the top and the finished page is told one time when %s", async (_, loadAgain) => {
  const server = stubServer(broken);
  renderApp("/app/insights");
  const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 });

  let finish!: (response: Response) => void;
  server.answerWith(() => new Promise((resolve) => (finish = resolve)));
  await loadAgain(again);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  expect(told()).toEqual(["Loading the reports and the data sources"]);

  finish(Response.json(MANY));
  expect(await screen.findByRole("region", { name: "What people reported" })).toBeDefined();
  expect(told()).toEqual([expect.stringMatching(/^Checked for new reports at \d\d:\d\d\.$/)]);
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  expect(server.asked).toHaveBeenCalledTimes(2);
});

test("after a visit to another page, new numbers take the place of the old ones", async () => {
  const { answerWith, router, asked } = await openPage(FEW);
  expect(region("What people reported").getByText("12 public reports.")).toBeDefined();
  await router.navigate("/app/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" }, { timeout: 5000 });

  answerWith(ok(MANY));
  await router.navigate("/app/insights");
  expect(await screen.findByRole("figure", { name: "Reports by month" })).toBeDefined();
  expect(region("What people reported").getByText("41 public reports.")).toBeDefined();
  expect(screen.queryByText("12 public reports.")).toBeNull();
  expect(asked).toHaveBeenCalledTimes(2);
});

test("when the newest numbers do not arrive, the page says from when the old ones are", async () => {
  const { answerWith, router, user } = await openPage(FEW);
  await router.navigate("/app/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" }, { timeout: 5000 });

  answerWith(offline);
  await router.navigate("/app/insights");
  const alert = await screen.findByRole("alert");
  expect(textOf(alert)).toMatch(
    /^The newest numbers did not load ?This page shows what it had at \d\d:\d\d\. We could not reach SheRoute\./,
  );
  expect(told()).toHaveLength(1);
  expect(region("What people reported").getByText("12 public reports.")).toBeDefined();

  let finish!: (response: Response) => void;
  answerWith(() => new Promise((resolve) => (finish = resolve)));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  expect(told()).toEqual([expect.stringMatching(/^Loading the newest numbers\. This page shows what it had at \d\d:\d\d\.$/)]);

  finish(Response.json(MANY));
  await waitFor(() => expect(told()).toEqual([expect.stringMatching(/^Checked for new reports at/)]));
  expect(screen.queryByText("12 public reports.")).toBeNull();
});

test("new numbers are told, also within one minute, and an answer with the same ones is not", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T10:00:00Z") });
  onTestFinished(() => void vi.useRealTimers());
  const at = (time: string) => vi.setSystemTime(new Date(`2026-12-25T${time}Z`));
  const { answerWith, router } = await openPage(FEW);
  expect(told()).toEqual(["Checked for new reports at 15:00."]);

  at("10:01:00");
  await router.navigate("/app/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" }, { timeout: 5000 });
  await router.navigate("/app/insights");
  expect(await screen.findByText("Checked for new reports at 15:01.")).toBeDefined(); // in sight, but not told
  expect(told()).toEqual([]);

  const changed = ["Checked for new reports at 15:01. The numbers have changed."];
  at("10:01:10");
  answerWith(ok(MANY));
  await comeBack();
  await waitFor(() => expect(told()).toEqual(changed));
  expect(screen.getAllByText(/^Checked for new reports/)).toHaveLength(1);

  // The same words are told again only when they were away in between.
  at("10:01:20");
  let finish!: (response: Response) => void;
  answerWith(() => new Promise((resolve) => (finish = resolve)));
  await comeBack();
  await waitFor(() => expect(told()).toEqual([]));
  expect(screen.getByText("Checked for new reports at 15:01.")).toBeDefined();
  finish(Response.json(FEW));
  await waitFor(() => expect(told()).toEqual(changed));

  at("10:02:00");
  answerWith(ok(FEW));
  await comeBack();
  expect(await screen.findByText("Checked for new reports at 15:02.")).toBeDefined();
  expect(told()).toEqual([]);
});

test.each<[string, Insights]>([
  [
    "a new month without a report",
    {
      ...MANY,
      by_month: { ...MANY.by_month, this_month: "2027-01", months: [...MANY.by_month.months, { month: "2027-01", count: 0 }] },
    },
  ],
  ["another file of the UK study", { ...MANY, sources: [...MANY.sources.slice(0, 2), { ...UK, holds: "Other words." }] }],
])("%s is not told as changed numbers", async (_, reply) => {
  const { answerWith } = await openPage(MANY);
  await waitFor(() => expect(told()).toHaveLength(1));
  answerWith(ok(reply));
  await comeBack();
  await waitFor(() => expect(told()).toEqual([]));
  answerWith(ok({ ...reply, by_category: { ...reply.by_category, other: 5 } }));
  await comeBack();
  await waitFor(() => expect(told()).toEqual([expect.stringMatching(/The numbers have changed\.$/)]));
});

test("after a failure the next answer is told, also when the numbers are the same", async () => {
  const { answerWith, user } = await openPage(FEW);
  answerWith(offline);
  await comeBack();
  await screen.findByRole("alert");
  answerWith(ok(FEW));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(told()).toEqual([expect.stringMatching(/^Checked for new reports at \d\d:\d\d\.$/)]));
});

// A screen reader says nothing about an element that stays with the same words. So each failure has a new one.
test("a second failure is told again", async () => {
  stubSaving();
  const { answerWith, router, user } = await openPage(FEW, offline);
  await user.click(downloadButton());
  const firstFile = await screen.findByRole("alert");
  await user.click(downloadButton());
  await waitFor(() => expect(screen.getByRole("alert")).not.toBe(firstFile));

  await router.navigate("/app/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings & Privacy" }, { timeout: 5000 });
  answerWith(offline);
  await router.navigate("/app/insights");
  const first = await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByRole("alert")).not.toBe(first));
});

test("the headings are in order, and each part has a name", async () => {
  await openPage(MANY);
  const headings = within(main()).getAllByRole("heading");
  const levels = headings.map((heading) => Number(heading.tagName.slice(1)));
  expect(levels[0]).toBe(1);
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  levels.slice(1).forEach((level, i) => expect(level - levels[i]!).toBeLessThanOrEqual(1));
  expect(within(main()).getAllByRole("heading", { level: 2 }).map(textOf)).toEqual([
    "What people reported",
    "Download the public reports",
    "Where the numbers about Peshawar come from",
    "A study that is not about Peshawar",
  ]);
  for (const heading of within(main()).getAllByRole("heading", { level: 2 })) {
    expect(screen.getByRole("region", { name: textOf(heading) })).toBeDefined();
  }
});

// No reports

test("without a report the page says why in the words of the server, and what will stand here", async () => {
  await openPage(EMPTY);
  const reports = region("What people reported");
  expect(reports.getByText(EMPTY.reports.plain)).toBeDefined();
  expect(reports.getByText(EMPTY.reports.why)).toBeDefined();
  expect(reports.getByText(EMPTY.by_month.reason)).toBeDefined();
  expect(reports.getByRole("heading", { level: 3, name: "What will stand here" })).toBeDefined();
  expect(reports.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
  expect(reports.getByRole("link", { name: "Send a report" }).getAttribute("href")).toBe("/app/reports");
  // The sources are there all the same.
  expect(region("Where the numbers about Peshawar come from").getByText(OSM.holds)).toBeDefined();
});

test("without a report there is no chart, no table, no zero and no file to download", async () => {
  await openPage(EMPTY);
  expect(screen.queryAllByRole("figure")).toEqual([]);
  expect(within(main()).queryAllByRole("img")).toEqual([]);
  expect(screen.queryByRole("button", { name: /All numbers in a table/ })).toBeNull();
  expect(screen.queryByRole("region", { name: "Download the public reports" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Download the file" })).toBeNull();
  expect(textOf(screen.getByRole("region", { name: "What people reported" }))).not.toMatch(/\b0\b/);
  expect(textOf(main())).not.toContain(NO_REPORT);
});

// Under 30 reports

test("with few reports the months stay hidden with the reason of the server", async () => {
  await openPage(FEW);
  const reports = region("What people reported");
  expect(reports.getByRole("heading", { level: 3, name: "Reports by month" })).toBeDefined();
  expect(reports.getByText(FEW.by_month.reason)).toBeDefined();
  expect(screen.queryByRole("figure", { name: "Reports by month" })).toBeNull();
  expect(reports.queryByRole("heading", { name: "What will stand here" })).toBeNull();
  expect(screen.getAllByRole("figure")).toHaveLength(2);
});

test.each([
  ["few", FEW],
  ["enough", MANY],
])("with %s reports the page says beside the count that few do not mean lower risk", async (_, reply) => {
  await openPage(reply);
  const reports = region("What people reported");
  expect(reports.getByText(reply.reports.plain)).toBeDefined();
  // In sight, not only behind a button.
  expect(reports.getByText(REPORTS_NOTE)).toBeDefined();
});

// The counts

test("categories stand from the most to the fewest, and one without a report gets a word and no zero", async () => {
  const { user } = await openPage(FEW);
  const chart = figure("Reports by category");
  const expected = [
    ["Poor lighting", "8"],
    ["Street harassment", "4"],
    ["Walkways and crossings", NO_REPORT],
    ["Worrying conditions", NO_REPORT],
    ["Something broken", NO_REPORT],
    ["Something else", NO_REPORT],
  ];
  expect(chart.getAllByRole("listitem").map(textOf)).toEqual(expected.map((row) => row.join(" ")));
  expect(chart.getAllByTestId("bar")).toHaveLength(2);

  await user.click(chart.getByRole("button", { name: /All numbers in a table/ }));
  const table = chart.getByRole("table", { name: /Peshawar.*Events from November 2025 to December 2026/ });
  expect(rowsOf(table)).toEqual(expected);
});

test("times of day stand in the order of the day, also when the server sends another one", async () => {
  const { user } = await openPage(FEW);
  const chart = figure("Reports by time of day");
  const expected = [
    ["Morning (5:00 to 12:00)", NO_REPORT],
    ["Afternoon (12:00 to 17:00)", NO_REPORT],
    ["Evening (17:00 to 21:00)", "3"],
    ["Night (21:00 to 5:00)", "9"],
  ];
  expect(chart.getAllByRole("listitem").map(textOf)).toEqual(expected.map((row) => row.join(" ")));
  await user.click(chart.getByRole("button", { name: /All numbers in a table/ }));
  expect(rowsOf(chart.getByRole("table"))).toEqual(expected);
});

test("months have a chart and a table that say the same, and the present month is marked", async () => {
  const { user } = await openPage(MANY);
  const chart = figure("Reports by month");
  expect(chart.getByText(MANY.by_month.reason)).toBeDefined();
  const drawing = chart.getByRole("img").getAttribute("aria-label")!;
  expect(drawing).toContain("Column chart with 4 columns.");
  expect(drawing).toContain(`${NO_REPORT}: October 2026.`);
  expect(drawing).toContain("Highest: September 2026, 24.");
  expect(drawing).toContain("Lowest: December 2026, so far, 5.");

  await user.click(chart.getByRole("button", { name: /All numbers in a table/ }));
  expect(rowsOf(chart.getByRole("table", { name: /Peshawar/ }))).toEqual([
    ["September 2026", "24"],
    ["October 2026", NO_REPORT],
    ["November 2026", "12"],
    ["December 2026, so far", "5"],
  ]);
});

test("the axis has a short name for each month, which cannot break into two lines", async () => {
  await openPage(MANY);
  const names = () =>
    [...main().querySelectorAll(".recharts-xAxis-tick-labels text")].map((name) => name.textContent);
  await waitFor(() => expect(names()).not.toHaveLength(0), { timeout: 5000 });
  // With a no-break space. At a usual one the year would go to a second line, for which there is no room.
  // "Nov 26" would read as a day in November.
  for (const name of names()) expect(name).toMatch(/^(Sep|Oct|Nov|Dec)\u00a0’26$/);
});

test("what can make the months misleading is one press away", async () => {
  const { user } = await openPage(MANY);
  await user.click(screen.getByRole("button", { name: "Why am I seeing this? Reports by month" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reports by month" }));
  expect(dialog.getByText(MONTHS_NOTE)).toBeDefined();
  expect(dialog.getByText(MANY.reports.why)).toBeDefined();
});

// The data sources

test("each source about Peshawar has its dates, its licence and how complete it is", async () => {
  await openPage(MANY);
  const sources = region("Where the numbers about Peshawar come from");
  expect(sources.getAllByRole("heading", { level: 3 }).map(textOf)).toEqual([OSM.name, "SheRoute community reports"]);
  for (const words of [OSM.holds, OSM.dates!, OSM.credit!, `Licence: ${OSM.licence}`]) {
    expect(sources.getByText(words), words).toBeDefined();
  }
  expect(sources.getByText("Low data coverage, 14%")).toBeDefined();
  for (const { what, evidence } of OSM.coverage) {
    expect(sources.getByText(what)).toBeDefined();
    expect(sources.getByText(evidence.note!)).toBeDefined();
  }
  expect(sources.getByText("Events from November 2025 to December 2026.")).toBeDefined();
  expect(sources.getByText(NO_LICENCE)).toBeDefined();
  expect(sources.getByText("Events that people reported")).toBeDefined();
});

test("the UK study has its own part with its label, and none of its numbers stand anywhere else", async () => {
  await openPage(MANY);
  const name = "A study that is not about Peshawar";
  const study = region(name);
  expect(screen.getByRole("heading", { level: 2, name, description: UK_LABEL })).toBeDefined();
  for (const words of [UK_LABEL, UK.name, UK.holds, UK.dates!, UK.credit!, `Licence: ${UK.licence}`]) {
    expect(study.getByText(words), words).toBeDefined();
  }
  expect(study.getByRole("link", { name: "See the study in Risk Intelligence" }).getAttribute("href")).toBe("/app/risk");

  const elsewhere = main().cloneNode(true) as HTMLElement;
  elsewhere.querySelector("section:last-of-type")!.remove();
  expect(textOf(elsewhere)).toContain(OSM.holds);
  expect(textOf(elsewhere)).not.toMatch(/513,748|STATS19|collision|Great Britain/);
  expect(textOf(screen.getByRole("region", { name }))).not.toContain("41");
});

test("without the results of the study the page says so in the words of the server", async () => {
  const holds = "We cannot show the results of the UK road-collision study right now.";
  const missing: Source = {
    ...UK,
    name: "UK road-collision study",
    available: false,
    holds,
    dates: null,
    credit: null,
    licence: null,
    coverage: [],
  };
  await openPage({ ...MANY, sources: [...MANY.sources.slice(0, 2), missing] });
  const study = region("A study that is not about Peshawar");
  expect(study.getByText(UK_LABEL)).toBeDefined();
  expect(study.getByText(holds)).toBeDefined();
  expect(study.getByText("Not available")).toBeDefined();
  expect(textOf(screen.getByRole("region", { name: "A study that is not about Peshawar" }))).not.toMatch(/licence/i);
  // The rest of the page is as before.
  expect(screen.getByRole("figure", { name: "Reports by month" })).toBeDefined();
});

test("when a licence is chosen, its name takes the place of the note everywhere", async () => {
  const chosen = MANY.sources.map((source) =>
    source.key === "reports" ? { ...source, licence: "Example Licence 1.0", licence_note: null } : source,
  );
  await openPage({ ...MANY, sources: chosen });
  expect(screen.getAllByText("Licence: Example Licence 1.0")).toHaveLength(2);
  expect(screen.queryByText(NO_LICENCE)).toBeNull();
});

// The file

test("the download asks for the file, saves it and says so, and the focus stays", async () => {
  const files = stubSaving();
  const { asked, user } = await openPage(MANY);
  const part = region("Download the public reports");
  expect(part.getByText(NO_LICENCE)).toBeDefined();
  expect(textOf(screen.getByRole("region", { name: "Download the public reports" }))).not.toMatch(
    /\b(free|allowed|permission|reuse|you (can|may) (use|share|copy|publish))\b/i,
  );

  await user.click(downloadButton());
  expect(await part.findByText("Your browser has the file: sheroute-public-reports.csv")).toBeDefined();
  expect(asked.mock.calls.map(([url]) => url)).toEqual(["/api/insights", "/api/insights/reports.csv"]);
  expect(asked.mock.calls[1]![1]).toMatchObject({ method: "GET", credentials: "same-origin" });
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ name: "sheroute-public-reports.csv", href: "blob:sheroute/1" });
  expect(await files[0]!.blob.text()).toContain("category,cell_lat");
  expect(document.activeElement).toBe(downloadButton());
  expect(told().filter((words) => words.includes("file"))).toHaveLength(1);
});

test("when all public reports go away while the focus is on the download, it goes to the words about that", async () => {
  const { answerWith } = await openPage(FEW);
  act(() => downloadButton().focus());
  answerWith(ok(EMPTY));
  await comeBack();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Download the file" })).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: EMPTY.reports.label })),
  );
});

test("the names of categories in the file that differ from the page are explained beside the download", async () => {
  await openPage(MANY);
  const words = textOf(screen.getByRole("region", { name: "Download the public reports" }));
  expect(words).toContain("pedestrian_infrastructure for “Walkways and crossings”");
  expect(words).toContain("concerning_conditions for “Worrying conditions”");
});

const GETTING = "Getting the file. On a slow connection this can take a few minutes.";

test("while the file is on its way, the page says so and a second press does nothing", async () => {
  const files = stubSaving();
  let finish!: (response: Response) => void;
  const { asked, user } = await openPage(MANY, () => new Promise((resolve) => (finish = resolve)));
  await user.click(downloadButton());
  expect(await region("Download the public reports").findByText(GETTING)).toBeDefined();
  await user.click(downloadButton());
  expect(asked).toHaveBeenCalledTimes(2);
  expect(files).toEqual([]);
  finish(csv());
  await waitFor(() => expect(files).toHaveLength(1));
});

test.each<[string, Reply, RegExp]>([
  ["the server fails", broken, /Something went wrong on our side/],
  ["there is no connection", offline, /could not reach SheRoute/],
  ["another page answers", wifiPage, /did not answer as expected/],
])("when %s, the page says that there is no file, and saves none", async (_, reply, reason) => {
  const files = stubSaving();
  const { fileIs, user } = await openPage(MANY, reply);
  await user.click(downloadButton());
  const alert = await region("Download the public reports").findByRole("alert");
  expect(textOf(alert)).toMatch(/^The file was not downloaded/);
  expect(textOf(alert)).toMatch(reason);
  expect(files).toEqual([]);
  expect(document.activeElement).toBe(downloadButton());
  expect(told().filter((words) => words.includes("file"))).toHaveLength(1);
  // The page itself stays as it is.
  expect(screen.getByRole("figure", { name: "Reports by month" })).toBeDefined();

  fileIs(csv);
  await user.click(downloadButton());
  await waitFor(() => expect(files).toHaveLength(1));
  expect(screen.queryByRole("alert")).toBeNull();
});

const inSilence: Reply = ({ signal }) =>
  new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
const halfAFile: Reply = ({ signal }) => {
  const body = new ReadableStream({
    start: (stream) => {
      stream.enqueue(new TextEncoder().encode(CSV_FILE));
      signal?.addEventListener("abort", () => stream.error(signal.reason));
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/csv" } });
};

test.each<[string, Reply]>([
  ["never answers", inSilence],
  ["stops in the middle of the file", halfAFile],
])("when the server %s, the wait ends after 3 minutes and the button works again", async (_, reply) => {
  const files = stubSaving();
  const { fileIs, user } = await openPage(MANY, reply);
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
  onTestFinished(() => timeout.mockRestore());
  await user.click(downloadButton());
  expect(timeout).toHaveBeenCalledExactlyOnceWith(180_000);
  expect(told()).toContain(GETTING);

  await act(async () => limit.abort(new DOMException("The time is over.", "TimeoutError")));
  const alert = await region("Download the public reports").findByRole("alert");
  expect(textOf(alert)).toBe("The file was not downloadedSheRoute did not answer in time. Please try again.");
  expect(told().filter((words) => /file|in time/.test(words))).toHaveLength(1);
  expect(files).toEqual([]);

  fileIs(csv);
  await user.click(downloadButton());
  await waitFor(() => expect(files).toHaveLength(1));
  expect(screen.queryByRole("alert")).toBeNull();
});
