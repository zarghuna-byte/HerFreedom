import { readFileSync } from "node:fs";

import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { count, percent } from "../../components/charts/format";
import type { components } from "../../services/api-types";
import { renderApp, stubMe, WAYS_TO_LOAD_AGAIN } from "../../test-utils";

type Study = components["schemas"]["MlResults"];

// The published results, so the expected texts and numbers are never written a second time.
const STUDY: Study = JSON.parse(
  readFileSync(`${import.meta.dirname}/../../../../data/processed/ml_results.json`, "utf8"),
);
const LABEL = STUDY.study_label;
const SECTIONS = [
  "What this study cannot do",
  "Three kinds of results",
  "What the records show",
  "How well the models did",
  "Right and wrong answers",
  "What the main model relied on",
  "Groups of collisions in Leeds",
  "Unusual records",
  "Data quality",
];
const TEST_YEAR = STUDY.classifier.year_sets.find(({ use }) => use === "test")!.years[0]!;

const [FIRST_SENTENCE, REST] = STUDY.classifier.plain_summary.split(/(?<=^[^.]*\.) /) as [string, string];

type Reply = () => Response | Promise<Response>;
const ok = (study: Study) => () => Response.json(study);
const missing = () =>
  Response.json(
    { detail: { code: "results_missing", message: "We cannot show the results of the study right now." } },
    { status: 503 },
  );
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const never = () => new Promise<Response>(() => {});

function stubStudy(first: Reply) {
  let reply = first;
  const others = stubMe("guest");
  const asked = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (typeof url === "string" && url.startsWith("/api/models/explore?")) {
        return Response.json({
          total: 0,
          years: STUDY.hotspots.years,
          year: null,
          anomalies_only: false,
          cluster: null,
          records: [],
          note: "Historical police-recorded road collisions in Great Britain.",
        });
      }
      if (url !== "/api/models/metrics") return others(url, init);
      asked();
      return reply();
    }),
  );
  return { asked, answerWith: (next: Reply) => (reply = next) };
}

/** Opens the page and waits for the results. */
async function openPage(study: Study = STUDY) {
  stubStudy(ok(study));
  const app = renderApp("/app/research/ml");
  await screen.findByRole("heading", { level: 2, name: "What this study cannot do" }, { timeout: 5000 });
  return app;
}

const main = () => screen.getByRole("main");
const section = (name: string) => within(screen.getByRole("region", { name }));
const figure = (name: string) => within(screen.getByRole("figure", { name }));
/** Opens the table of every chart. */
async function openAllTables() {
  const buttons = within(main()).getAllByRole("button", { name: /^All numbers in a table/ });
  for (const button of buttons) button.click();
  await waitFor(() => expect(within(main()).getAllByRole("table").length).toBeGreaterThan(buttons.length));
}
const banner = () => within(main()).getByRole("note");
/** Words as a reader gets them, without the line breaks of the layout. */
const textOf = (element: Element) => element.textContent!.replace(/\s+/g, " ");

test.each<[string, Reply, RegExp]>([
  ["loading", never, /^Loading the results of the study$/],
  ["ready", ok(STUDY), /^What this study cannot do$/],
  ["not made yet", missing, /^We cannot show the results of the study right now\.$/],
  ["offline", offline, /could not reach SheRoute/],
  ["an answer that is not ours", () => new Response("<html>", { status: 502 }), /did not answer as expected/],
])("the banner is there when the page is %s", async (_, reply, sign) => {
  stubStudy(reply);
  renderApp("/app/research/ml");
  expect(await screen.findByText(sign, {}, { timeout: 5000 })).toBeDefined();
  expect(screen.getByRole("heading", { level: 1, name: "ML Intelligence" })).toBeDefined();
  expect(banner().textContent).toBe(LABEL);
});

test("each section names the study by itself, because the banner is not always in sight", async () => {
  await openPage();
  expect(within(main()).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(SECTIONS);
  for (const name of SECTIONS) {
    expect(section(name).getByText(LABEL.split(".")[0]!), name).toBeDefined();
    const heading = screen.getByRole("heading", { level: 2, name, description: LABEL });
    // A browser reads a label in place of the text, also for a description. The line above does not notice that.
    const described = document.getElementById(heading.getAttribute("aria-describedby")!)!;
    expect(described.matches("[aria-label], [aria-labelledby], :has([aria-label], [aria-labelledby])")).toBe(false);
  }
});

test("each table says where and when, also for a reader who jumps to it", async () => {
  await openPage();
  await openAllTables();
  const all = within(main()).getAllByRole("table");
  expect(all.length).toBeGreaterThan(15);
  const withPlaceAndYear = within(main()).getAllByRole("table", { name: /(Great Britain|Leeds, England),? .*20\d\d/ });
  expect(all.filter((table) => !withPlaceAndYear.includes(table)).map(textOf)).toEqual([]);
  // Also in sight. The heading of the section can be some screens above.
  const captions = all.flatMap((table) => table.querySelector("caption")?.textContent ?? []);
  expect(captions.length).toBeGreaterThan(10);
  const inSight = (caption: string) => within(main()).queryAllByText(caption, { ignore: ".sr-only" }).length > 0;
  expect(captions.filter((caption) => !inSight(caption))).toEqual([]);
  expect(screen.getByRole("heading", { level: 3, name: "Map of the groups in Leeds" })).toBeDefined();
});

test("without results the page says how to make them, and shows them after another try", async () => {
  const server = stubStudy(missing);
  const { user } = renderApp("/app/research/ml");
  expect(await screen.findByRole("heading", { level: 2, name: "How to make the results" })).toBeDefined();
  expect(within(main()).getByText("make ml")).toBeDefined();

  server.answerWith(ok(STUDY));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { level: 2, name: "What this study cannot do" })).toBeDefined();
  expect(screen.queryByText("make ml")).toBeNull();
  expect(server.asked).toHaveBeenCalledTimes(2);
});

test.each(WAYS_TO_LOAD_AGAIN)("the focus goes to the heading of the page when %s", async (_, loadAgain) => {
  const server = stubStudy(offline);
  renderApp("/app/research/ml");
  const button = await screen.findByRole("button", { name: "Try again" });
  let finish!: (response: Response) => void;
  server.answerWith(() => new Promise((resolve) => (finish = resolve)));
  await loadAgain(button);
  const heading = screen.getByRole("heading", { level: 1 });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(within(main()).getByRole("status").textContent).toBe("Loading the results of the study");
  await act(async () => finish(Response.json(STUDY)));
  await screen.findByRole("heading", { level: 2, name: "What this study cannot do" });
  expect(document.activeElement).toBe(heading);
});

test("with no connection there is no setup help, only another try", async () => {
  stubStudy(offline);
  renderApp("/app/research/ml");
  expect(await screen.findByRole("button", { name: "Try again" })).toBeDefined();
  expect(screen.queryByText("make ml")).toBeNull();
});

test("the page opens with what the study cannot do, before any other result", async () => {
  await openPage();
  const [first] = within(main()).getAllByRole("heading", { level: 2 });
  expect(first!.textContent).toBe("What this study cannot do");
  const words = textOf(main());
  const summary = words.indexOf(FIRST_SENTENCE);
  expect(summary).toBeGreaterThan(0);
  expect(words.slice(0, summary)).not.toMatch(/\d/); // no number at all comes before it

  // The links stand after the first sentence, or a phone shows them far down. The rest follows them, word by word.
  const links = words.indexOf("On this page");
  const rest = words.indexOf(REST);
  expect(links).toBeGreaterThan(summary);
  expect(rest).toBeGreaterThan(links);
  expect(words.slice(summary, links).trim()).toBe(FIRST_SENTENCE);
  expect(words.split(FIRST_SENTENCE)).toHaveLength(2); // once
  expect(`${FIRST_SENTENCE} ${REST}`).toBe(STUDY.classifier.plain_summary);
});

test("the texts of the study are shown word by word", async () => {
  await openPage();
  await screen.findByRole("region", { name: "Map of the groups of collisions in Leeds" }, { timeout: 5000 });
  const words = textOf(main());
  const { patterns, classifier, hotspots, anomalies, data_quality, dataset } = STUDY;
  const texts = [
    patterns.note,
    ...[patterns.hour, patterns.month, patterns.light, patterns.weather, patterns.severity].map(({ plain }) => plain),
    classifier.question,
    REST, // the first sentence has its own test
    ...classifier.limitations,
    classifier.importance.plain,
    hotspots.plain_summary,
    hotspots.radius_note,
    hotspots.severity_note,
    hotspots.choice.plain,
    hotspots.stability.plain,
    ...hotspots.limitations,
    anomalies.meaning,
    anomalies.plain_summary,
    anomalies.repeat_check.plain,
    anomalies.missing.plain,
    ...anomalies.limitations,
    ...data_quality.notes,
    dataset.evidence.note,
    dataset.attribution,
  ];
  for (const text of texts) expect(words).toContain(text);
  // The check against later collisions is part of the summary already.
  expect(words.split(hotspots.nearby_check.plain)).toHaveLength(2);
});

test("the Leeds collision map exposes its year and cluster filters", async () => {
  await openPage();
  await screen.findByRole("region", { name: "Map of the groups of collisions in Leeds" }, { timeout: 5000 });
  await openAllTables();
  const page = main().cloneNode(true) as HTMLElement;
  page.querySelector('[role="note"]')!.remove();
  expect(page.outerHTML).not.toMatch(/peshawar/i); // the names of controls and titles count too
  expect(within(main()).getByRole("combobox", { name: "Year" })).toBeDefined();
  expect(within(main()).getByRole("combobox", { name: "K-Means group" })).toBeDefined();
  expect(within(main()).queryByRole("button", { name: /location/i })).toBeNull();
});

test("words that promise too much are not on the page", async () => {
  await openPage();
  expect(textOf(main())).not.toMatch(
    /hotspot|safest|completely safe|guaranteed safe|unsafe route|dangerous (area|route)|coming in this build/i,
  );
});

test("pattern, classification and prediction are explained, and nothing here is a prediction", async () => {
  await openPage();
  const kinds = section("Three kinds of results");
  expect(kinds.getAllByRole("term").map((term) => term.textContent)).toEqual(["Pattern", "Classification", "Prediction"]);
  expect(kinds.getByText(/This page has none/)).toBeDefined();
  // The two methods that learn are explained before their first score.
  const { random_forest, logistic_regression } = STUDY.classifier.models;
  expect(kinds.getByText(new RegExp(`^${random_forest.label}`)).parentElement!.textContent).toMatch(/yes-or-no questions/);
  expect(kinds.getByText(new RegExp(`^${logistic_regression.label}`)).parentElement!.textContent).toMatch(/a weight/);
  const kindOf = (name: string) => section(name).getByText(/^Kind of result: /).textContent;
  expect(kindOf("What the records show")).toBe("Kind of result: Pattern");
  expect(kindOf("How well the models did")).toBe("Kind of result: Classification");
  expect(kindOf("What the main model relied on")).toBe("Kind of result: Classification");
  expect(kindOf("Groups of collisions in Leeds")).toBe("Kind of result: Pattern");
  expect(kindOf("Unusual records")).toBe("Kind of result: Pattern");
});

/** The scores of one severity, from the counts. */
function scoresOf(matrix: number[][], i: number) {
  const right = matrix[i]![i]!;
  const recorded = matrix[i]!.reduce((sum, value) => sum + value, 0);
  const answered = matrix.reduce((sum, row) => sum + row[i]!, 0);
  return {
    recall: right / recorded,
    precision: answered === 0 ? 0 : right / answered,
    f1: (2 * right) / (recorded + answered),
  };
}

function averages({ confusion_matrix }: { confusion_matrix: number[][] }) {
  const all = confusion_matrix.map((_, i) => scoresOf(confusion_matrix, i));
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return { macro_f1: average(all.map(({ f1 }) => f1)), balanced_accuracy: average(all.map(({ recall }) => recall)) };
}

test("a score and the share in the table of answers are the same number", async () => {
  await openPage();
  const { classes, models } = STUDY.classifier;
  const table = screen.getByRole("table", { name: new RegExp(`^${classes[0]!.label}: `) });
  const [recall] = within(within(table).getAllByRole("row")[1]!).getAllByRole("cell");
  const counts = models.random_forest.confusion_matrix[0]!;
  const share = counts[0]! / counts.reduce((sum, value) => sum + value, 0);
  expect(recall!.textContent).toBe(share.toFixed(3));
  expect(section("Right and wrong answers").getAllByText(percent(share))).not.toHaveLength(0);
});

test("both simple methods stand beside the forest, wherever there is a score or an answer", async () => {
  const { user } = await openPage();
  const { random_forest, logistic_regression, majority_class } = STUDY.classifier.models;
  const models = [random_forest, logistic_regression, majority_class];
  const names = [`${random_forest.label} (main model)`, logistic_regression.label, majority_class.label];
  const scores = section("How well the models did");

  for (const [score, key] of [
    ["Macro-F1", "macro_f1"],
    ["Balanced accuracy", "balanced_accuracy"],
  ] as const) {
    const lines = within(scores.getByRole("list", { name: score })).getAllByRole("listitem");
    expect(lines.map(textOf)).toEqual(models.map((model, i) => `${names[i]} ${averages(model)[key].toFixed(3)}`));
    for (const model of models) expect(averages(model)[key]).toBeCloseTo(model[key], 4); // the file agrees
    // The line ends at 1, the best score there is. So a weak score looks weak.
    expect(lines.map((line) => parseFloat(within(line).getByTestId("bar").style.width))).toEqual(
      models.map((model) => expect.closeTo(averages(model)[key] * 100, 1)),
    );
  }

  for (const [i, { label, support }] of random_forest.per_class.entries()) {
    const caption = `${label}: ${count(support)} collisions, ${STUDY.dataset.area}, ${TEST_YEAR}`;
    const table = within(scores.getByRole("table", { name: caption }));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell").map(textOf))).toEqual(
      models.map((model) => {
        const { recall, precision, f1 } = scoresOf(model.confusion_matrix, i);
        // The file has the same scores, but rounded. Rounding them again would give 0.356 for 518 of 1,453.
        expect([recall, precision, f1]).toEqual(
          [model.per_class[i]!.recall, model.per_class[i]!.precision, model.per_class[i]!.f1].map((value) =>
            expect.closeTo(value, 4),
          ),
        );
        return [recall.toFixed(3), precision.toFixed(3), f1.toFixed(3)];
      }),
    );
    expect(table.getAllByRole("rowheader").map(textOf)).toEqual(names);
  }

  const answers = section("Right and wrong answers");
  expect(answers.getAllByRole("table")).toHaveLength(models.length);
  await user.click(figure("Two scores for the three methods").getByRole("button", { name: /^All numbers/ }));
  expect(figure("Two scores for the three methods").getAllByRole("rowheader").map(textOf)).toEqual(names);
});

test("each score has an explanation in plain words", async () => {
  const { user } = await openPage();
  for (const [name, words] of [
    ["Macro-F1", /each severity counts the same/],
    ["Balanced accuracy", /averaged over the severities/],
    ["Recall", /share .* that the method found/],
    ["Precision", /share .* that were right/],
    ["F1", /high only when both/],
    ["Fall of the score", /mixed up between collisions/],
    ["Times as common", /divided by/],
  ] as const) {
    const onScreen = () => screen.queryAllByRole("tooltip").filter(({ textContent }) => words.test(textContent!));
    expect(onScreen(), name).toHaveLength(0); // it is always in the page, but hidden
    await user.click(within(main()).getByRole("button", { name: `About ${name}` }));
    expect(onScreen(), name).toHaveLength(1);
  }
});

test("each row of answers has its total and its shares, and the numbers are written out", async () => {
  await openPage();
  const answers = section("Right and wrong answers");
  for (const model of [
    STUDY.classifier.models.random_forest,
    STUDY.classifier.models.logistic_regression,
    STUDY.classifier.models.majority_class,
  ]) {
    const table = within(answers.getByRole("table", { name: new RegExp(`^${model.label}`) }));
    const rows = table.getAllByRole("row").slice(-model.confusion_matrix.length);
    for (const [i, counts] of model.confusion_matrix.entries()) {
      const total = counts.reduce((sum, value) => sum + value, 0);
      const cells = within(rows[i]!).getAllByRole("cell");
      expect(within(rows[i]!).getByRole("rowheader").textContent).toBe(STUDY.classifier.classes[i]!.label);
      expect(cells.map(textOf)).toEqual([
        ...counts.map((value, j) => `${percent(value / total)} ${count(value)}${i === j ? " right answers" : ""}`),
        count(total),
      ]);
      // Shaded by the share in the row, not by the count.
      for (const [j, value] of counts.entries()) {
        expect(parseFloat(cells[j]!.style.getPropertyValue("--share"))).toBeCloseTo((value / total) * 100, 1);
      }
    }
  }
});

test("the severity of several years stands beside the change in how it is recorded", async () => {
  const { user } = await openPage();
  expect(textOf(figure("Severity").getByRole("list").closest("figure")!)).toContain(STUDY.patterns.severity.plain);

  // The page finds this remark by its words. Without one, the shares below would stand alone.
  const [remark, ...others] = STUDY.data_quality.notes.filter((note) => note.includes("severity"));
  expect(remark).toMatch(/record severity changed/);
  expect(others).toEqual([]);
  const card = screen.getByRole("figure", { name: "Severity that follows from the injuries" }).parentElement!
    .parentElement!;
  expect(textOf(card)).toContain(remark!);
  const table = within(within(card).getByRole("table", { name: /^Share of collisions recorded as serious/ }));
  const { all, injury_based, other } = STUDY.data_quality.serious_share_per_year;
  expect(table.getAllByRole("row").slice(1).map((row) => [...row.children].map(textOf))).toEqual(
    Object.keys(all!).map((year) => [year, percent(all![year]!), percent(injury_based![year]!), percent(other![year]!)]),
  );
  // Said once in this section, although the page takes it out of the list of notes.
  expect(textOf(screen.getByRole("region", { name: "Data quality" })).split(remark!)).toHaveLength(2);

  await user.click(within(card).getByRole("button", { name: /^All numbers/ }));
  const shares = Object.values(STUDY.data_quality.injury_based_share_per_year);
  for (const share of shares) expect(within(card).getAllByRole("cell", { name: percent(share) })).not.toHaveLength(0);
});

test("the tables hold every number of the charts, also what has no value", async () => {
  const { user } = await openPage();
  const { hour, weather } = STUDY.patterns;
  for (const [name, { counts, no_value }] of [
    ["Hour of the day", hour],
    ["Weather", weather],
  ] as const) {
    await user.click(figure(name).getByRole("button", { name: `All numbers in a table: ${name}` }));
    const known = counts.reduce((sum, item) => sum + item.count, 0);
    const rows = figure(name).getAllByRole("row").slice(1);
    expect(rows.map((row) => [...row.children].map(textOf))).toEqual([
      ...counts.map((item) => [item.label, count(item.count), percent(item.count / known)]),
      ...(no_value > 0 ? [["No value in the record", count(no_value), "not counted"]] : []),
    ]);
  }

  const importance = figure("Fall of the score");
  await user.click(importance.getByRole("button", { name: /^All numbers/ }));
  expect(importance.getAllByRole("rowheader")).toHaveLength(STUDY.classifier.importance.features.length);
  const unusual = figure("Conditions that stand out");
  await user.click(unusual.getByRole("button", { name: /^All numbers/ }));
  expect(unusual.getAllByRole("rowheader")).toHaveLength(STUDY.anomalies.conditions.length);
});

test("a detail whose share of blanks is not in the results is not shown as never blank", async () => {
  const other = structuredClone(STUDY);
  const { key, label } = other.classifier.features.find(({ key }) => key === "road_type")!;
  delete other.data_quality.missing_share[key];
  const { user } = await openPage(other);
  const blanks = figure("Details without a value");
  expect(blanks.queryByText(label)).toBeNull();
  await user.click(blanks.getByRole("button", { name: /^All numbers/ }));
  const row = blanks.getByRole("rowheader", { name: label }).parentElement!;
  expect(textOf(row.children[1]!)).toBe("Not known");
});

test("the numbers come from the answer of the server, not from the page", async () => {
  const other = structuredClone(STUDY);
  other.classifier.models.random_forest.confusion_matrix = [
    [10, 30, 60],
    [0, 100, 0],
    [0, 0, 100],
  ];
  other.patterns.light.counts = [{ code: 1, label: "Daylight", count: 77 }];
  other.hotspots.groups = [{ ...other.hotspots.groups[0]!, collisions: 4321, radius_m: 2700 }];
  other.data_quality.injury_based_share_per_year = { "2030": 0.111 };
  await openPage(other);
  const balanced = section("How well the models did").getByRole("list", { name: "Balanced accuracy" });
  expect(within(balanced).getByText("0.700")).toBeDefined(); // the average of 0.1, 1 and 1
  expect(section("Right and wrong answers").getByText("10.0%")).toBeDefined();
  expect(figure("Light").getByRole("listitem").textContent).toBe("Daylight 77");
  const groups = section("Groups of collisions in Leeds");
  expect(groups.getAllByRole("rowheader")).toHaveLength(1);
  expect(groups.getByRole("cell", { name: "4,321" })).toBeDefined();
  expect(groups.getByRole("cell", { name: "2.7 km" })).toBeDefined();
  expect(
    await screen.findByRole("img", { name: "Column chart with 1 column. The only value: 2030, 11.1%." }, { timeout: 5000 }),
  ).toBeDefined();
});

test("the list has the same groups as the map, and the note about severity is beside it", async () => {
  await openPage();
  const table = section("Groups of collisions in Leeds").getByRole("table");
  const rows = [...table.querySelectorAll("tbody tr")].map((row) => [...row.children].map(textOf));
  expect(rows.map(([name, , ...others]) => [name, ...others])).toEqual(
    STUDY.hotspots.groups.map(({ number, latitude, longitude, collisions, radius_m, severity }) => [
      `Group ${number}`,
      count(collisions),
      `${(radius_m / 1000).toFixed(1)} km`,
      `${percent(severity[0]!.count / collisions)} (${count(severity[0]!.count)})`,
      `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`,
    ]),
  );
  const card = within(table.closest<HTMLElement>(".rounded-card")!);
  expect(card.getByText(STUDY.hotspots.severity_note)).toBeDefined();
});

test("the list says in words where a group is, and from which point", async () => {
  const other = structuredClone(STUDY);
  const [group] = other.hotspots.groups;
  // One hundredth of a degree is 1.1 km to the north and here 0.7 km to the east.
  other.hotspots.groups = [
    { ...group!, number: 1, latitude: 53.8903, longitude: -1.5497 },
    { ...group!, number: 2, latitude: 53.8003, longitude: -1.3973 },
    { ...group!, number: 3, latitude: 53.7553, longitude: -1.6259 },
  ];
  await openPage(other);
  const leeds = section("Groups of collisions in Leeds");
  const places = [...leeds.getByRole("table").querySelectorAll("tbody tr")].map((row) => row.children[1]!.textContent);
  expect(places).toEqual(["10.0 km north", "10.0 km east", "7.1 km south-west"]);
  expect(leeds.getByText(/Leeds Town Hall/)).toBeDefined();
});

test("the way from the city centre to each group is right", async () => {
  // Calculated in another way than on the page: as points in space, on the shape of the earth that GPS uses (WGS 84).
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const inSpace = (latitude: number, longitude: number) => {
    const [lat, lon] = [radians(latitude), radians(longitude)];
    const flat = 0.00669437999014;
    const n = 6_378_137 / Math.sqrt(1 - flat * Math.sin(lat) ** 2);
    return [n * Math.cos(lat) * Math.cos(lon), n * Math.cos(lat) * Math.sin(lon), n * (1 - flat) * Math.sin(lat)];
  };
  const centre = [53.8003, -1.5497] as const; // Leeds Town Hall
  const between = (a: number[], b: number[]) => Math.hypot(...a.map((value, i) => value - b[i]!));
  const compass = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

  await openPage();
  const rows = [...section("Groups of collisions in Leeds").getByRole("table").querySelectorAll("tbody tr")];
  expect(rows.map((row) => row.children[1]!.textContent)).toEqual(
    STUDY.hotspots.groups.map(({ latitude, longitude }) => {
      const group = inSpace(latitude, longitude);
      // The direction is the one of the eight whose point, as far away as the group, is nearest to the group.
      const metres = between(inSpace(...centre), group);
      const nearest = compass
        .map((name, i) => {
          const north = (Math.cos(radians(i * 45)) * metres) / 6_371_000;
          const east = (Math.sin(radians(i * 45)) * metres) / 6_371_000 / Math.cos(radians(centre[0]));
          const point = inSpace(centre[0] + (north * 180) / Math.PI, centre[1] + (east * 180) / Math.PI);
          return { name, away: between(point, group) };
        })
        .sort((a, b) => a.away - b.away)[0]!;
      return `${(metres / 1000).toFixed(1)} km ${nearest.name}`;
    }),
  );
});

test("the map asks for no pictures before it comes near the screen", async () => {
  let seen: (entries: { isIntersecting: boolean }[]) => void;
  const stop = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(report: typeof seen) {
        seen = report;
      }
      observe() {}
      disconnect = stop;
    },
  );
  const { container } = await openPage();
  const pictures = () => container.querySelector(".leaflet-container");
  act(() => seen([{ isIntersecting: false }]));
  await new Promise((done) => setTimeout(done, 300)); // more than the file of the map needs
  expect(pictures()).toBeNull();

  act(() => seen([{ isIntersecting: true }]));
  await waitFor(() => expect(pictures()).not.toBeNull(), { timeout: 5000 });
  expect(stop).toHaveBeenCalled();
});

test("the meaning of unusual stands with the unusual records", async () => {
  await openPage();
  const card = screen.getByRole("figure", { name: "Conditions that stand out" }).parentElement!;
  expect(within(card).getByText(STUDY.anomalies.meaning)).toBeDefined();
  const { conditions, flagged, records, plain_summary } = STUDY.anomalies;
  for (const [i, { detail, value, times, ...counts }] of conditions.slice(0, 3).entries()) {
    const [ofUnusual, ofAll] = [percent(counts.flagged / flagged), percent(counts.all_records / records)];
    expect(textOf(within(card).getAllByRole("listitem")[i]!)).toBe(
      `${detail}: ${value} (${times.toFixed(1)} times as common) Unusual records ${ofUnusual} All records ${ofAll}`,
    );
    // The text of the study has the same numbers. The rounded shares in the file would give 2.3% for its 2.2%.
    expect(plain_summary).toContain(`(${ofUnusual} of the unusual records, ${ofAll} of all)`);
  }
});

test("the source, its licence and the completeness of the data are named", async () => {
  await openPage();
  const quality = section("Data quality");
  expect(quality.getByRole("link", { name: new RegExp(STUDY.dataset.name) }).getAttribute("href")).toBe(STUDY.dataset.url);
  expect(quality.getByRole("link", { name: new RegExp(STUDY.dataset.licence) }).getAttribute("href")).toBe(
    STUDY.dataset.licence_url,
  );
  expect(quality.getByText(/High data coverage, 99%/)).toBeDefined();
  expect(quality.getByText("Collected").nextElementSibling!.textContent).toBe("2021 to 2025");
});

test("a link to a part of the page takes the focus there", async () => {
  const { user } = await openPage();
  await user.click(within(screen.getByRole("navigation", { name: "On this page" })).getByRole("link", { name: "Unusual records" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Unusual records" }));
});

test("each section has a way back to the list of sections", async () => {
  const { user } = await openPage();
  for (const name of SECTIONS.slice(1)) {
    await user.click(section(name).getByRole("link", { name: "Back to the list of sections" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "On this page" }));
  }
});

test("the share of data coverage stands with what it counts and what is not in the files", async () => {
  await openPage();
  const records = section("What the records show");
  const card = records.getByText(/High data coverage, 99%/).closest("div")!.parentElement!;
  expect(textOf(card)).toContain(STUDY.dataset.evidence.note);
  expect(textOf(card)).toContain("only collisions that the police recorded and in which someone was hurt");
});

test("the fall of the score says where it starts, and which falls are not sure", async () => {
  await openPage();
  const { score_before, features } = STUDY.classifier.importance;
  expect(textOf(screen.getByRole("figure", { name: "Fall of the score" }))).toContain(
    `starts at ${score_before.toFixed(3)}`,
  );
  const lines = figure("Fall of the score").getAllByRole("listitem").map(textOf);
  expect(lines).toEqual(
    features
      .slice(0, lines.length)
      .map(({ label, mean, spread }) =>
        spread > mean / 2 ? `${label} (spread ${spread.toFixed(4)}) ${mean.toFixed(4)}` : `${label} ${mean.toFixed(4)}`,
      ),
  );
  expect(lines.filter((line) => line.includes("spread")).length).toBeGreaterThan(0);
});

test("every share in a table has one decimal", async () => {
  await openPage();
  await openAllTables();
  const shares = within(main())
    .getAllByRole("cell")
    .flatMap((cell) => cell.textContent!.match(/[\d.]+%/g) ?? []);
  expect(shares.length).toBeGreaterThan(100);
  expect(shares.filter((share) => !/^\d+\.\d%$/.test(share))).toEqual([]);
});
