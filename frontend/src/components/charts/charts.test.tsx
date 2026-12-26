import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, onTestFinished, test, vi } from "vitest";

import { BarList } from "./BarList";
import { ChartFigure } from "./ChartFigure";
import { ColumnChart } from "./ColumnChart";
import { DataTable } from "./DataTable";
import { count, percent } from "./format";

const MONTHS = [
  { label: "January", short: "Jan", value: 1200 },
  { label: "February", short: "Feb", value: 300 },
  { label: "March", short: "Mar", value: 0 },
  { label: "April", short: "Apr", value: 600 },
];

test("numbers are written the same way everywhere, and a very small share is not shown as none", () => {
  expect(count(1234567)).toBe("1,234,567");
  expect(percent(0.4567)).toBe("45.7%");
  // One decimal for each, so that the numbers of a table stand under each other.
  expect(percent(0.28)).toBe("28.0%");
  expect(percent(1)).toBe("100.0%");
  expect(percent(0)).toBe("0.0%");
  expect(percent(0.00001)).toBe("under 0.1%");
});

test("a figure has a name, says what it is about, and keeps its table behind a button", async () => {
  const user = userEvent.setup();
  render(
    <ChartFigure
      title="Month"
      about="Things counted in the test"
      text="Most in January."
      table={{ columns: ["Month", "Things"], rows: MONTHS.map(({ label, value }) => [label, count(value)]) }}
    >
      <p>The chart</p>
    </ChartFigure>,
  );
  const figure = within(screen.getByRole("figure", { name: "Month" }));
  expect(figure.getByRole("heading", { level: 3, name: "Month" })).toBeDefined();
  expect(figure.getByText("Things counted in the test")).toBeDefined();
  expect(figure.getByText("Most in January.")).toBeDefined();
  expect(figure.queryByRole("table")).toBeNull();

  const button = figure.getByRole("button", { name: "All numbers in a table: Month" });
  expect(button.getAttribute("aria-expanded")).toBe("false");
  await user.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  const table = within(figure.getByRole("table", { name: "Month. Things counted in the test" }));
  expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Month", "Things"]);
  expect(table.getAllByRole("row").slice(1).map((row) => row.textContent)).toEqual([
    "January1,200",
    "February300",
    "March0",
    "April600",
  ]);
  expect(table.getByRole("rowheader", { name: "March" })).toBeDefined();
  // What the table holds is in sight above it. On a phone the title of the chart is no longer on the screen there.
  expect(figure.getByText("Month. Things counted in the test", { ignore: ".sr-only" })).toBeDefined();

  await user.click(button);
  expect(figure.queryByRole("table")).toBeNull();
});

test("a table that is too wide scrolls by itself, also with the keyboard, and only then is it a stop of its own", async () => {
  const user = userEvent.setup();
  let width = 600;
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = () => act(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  render(<DataTable caption="Things by month" columns={["Month", "Things"]} rows={[["January", "1,200"]]} />);
  const box = () => screen.queryByRole("region", { name: "Things by month" });
  expect(box()).toBeNull();
  expect(document.querySelector("[tabindex]")).toBeNull();
  expect(screen.getByRole("table", { name: "Things by month" })).toBeDefined();

  // As when she turns the phone.
  width = 300;
  resize();
  expect(box()!.tabIndex).toBe(0);
  width = 600;
  resize();
  expect(box()).toBeNull();

  // While the box has the focus it stays a stop. Otherwise the focus would be lost.
  width = 300;
  resize();
  await user.tab();
  expect(document.activeElement).toBe(box());
  width = 600;
  resize();
  expect(box()?.tabIndex).toBe(0);
  await user.tab();
  expect(box()).toBeNull();
});

const widths = () => screen.getAllByTestId("bar").map((bar) => bar.style.width);

test("a bar list writes every value, and the bars start at zero", () => {
  render(<BarList items={MONTHS} format={count} />);
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "January 1,200",
    "February 300",
    "March 0",
    "April 600",
  ]);
  expect(widths()).toEqual(["100%", "25%", "0%", "50%"]);
});

test("with a fixed end, the longest bar does not fill the line", () => {
  render(<BarList items={[{ label: "Weak", value: 0.4 }]} format={(value) => value.toFixed(1)} max={1} />);
  expect(widths()).toEqual(["40%"]);
});

test("a value below zero has no bar and keeps its sign", () => {
  render(
    <BarList
      items={[
        { label: "Up", value: 0.5 },
        { label: "Down", value: -0.25 },
      ]}
      format={String}
    />,
  );
  expect(widths()).toEqual(["100%", "0%"]);
  expect(screen.getByText("-0.25")).toBeDefined();
});

test("a list with only zeros draws no bars", () => {
  render(<BarList items={[{ label: "None", value: 0 }]} format={count} />);
  expect(widths()).toEqual(["0%"]);
});

test("two values of a line carry their names, not only a colour", () => {
  render(
    <BarList
      items={[{ label: "Bus", value: 0.2, compareWith: 0.05 }]}
      names={{ value: "Unusual records", compareWith: "All records" }}
      format={percent}
    />,
  );
  expect(screen.getByRole("listitem").textContent).toBe("Bus Unusual records 20.0% All records 5.0%");
  expect(widths()).toEqual(["100%", "25%"]);
});

test("a value that is missing gets a word, and is not written as zero", () => {
  const { rerender } = render(
    <BarList
      items={[{ label: "Fog", value: 4 }]}
      names={{ value: "Unusual records", compareWith: "All records" }}
      format={String}
    />,
  );
  expect(screen.getByRole("listitem").textContent).toBe("Fog Unusual records 4 All records Not known");

  rerender(
    <BarList
      items={[
        { label: "Dark street", value: 9 },
        { label: "Followed", value: null },
      ]}
      format={count}
      max={9}
      noValue="Hidden"
    />,
  );
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Dark street 9", "Followed Hidden"]);
  expect(widths()).toEqual(["100%"]); // no bar, also not an empty one
});

test("a line can have a few more words beside its name", () => {
  render(<BarList items={[{ label: "Speed limit", value: 5, note: "spread 3" }]} format={count} />);
  expect(screen.getByRole("listitem").textContent).toBe("Speed limit (spread 3) 5");
});

test("without any items there is a text of the page in place of a chart, a list or a table", () => {
  render(
    <ChartFigure title="Month" about="Test" table={{ columns: ["Month", "Reports"], rows: [] }}>
      <ColumnChart items={[]} format={count} empty="No reports yet." />
      <BarList items={[]} format={count} empty="No categories yet." />
      <DataTable caption="Areas" columns={["Area", "Reports"]} rows={[]} empty="No areas yet." />
    </ChartFigure>,
  );
  for (const text of ["No reports yet.", "No categories yet.", "No areas yet."]) expect(screen.getByText(text)).toBeDefined();
  for (const role of ["img", "list", "table", "button"]) expect(screen.queryByRole(role)).toBeNull();
});

/** The height of each column. jsdom has no layout, so Recharts draws the chart 100 px wide and 100 px high. */
const columnHeights = (chart: HTMLElement) =>
  [...chart.querySelectorAll(".recharts-bar-rectangle path")].map((column) => Number(column.getAttribute("height")));

test("a column chart is one picture with a short text, and its columns start at zero", async () => {
  render(<ColumnChart items={MONTHS} format={count} />);
  const chart = screen.getByRole("img", {
    name: "Column chart with 4 columns. Highest: January, 1,200. Lowest: March, 0.",
  });
  // The drawing comes later, in its own file. March has nothing, so it has no column.
  await waitFor(() => expect(columnHeights(chart)).toHaveLength(3), { timeout: 5000 });
  const [january, february, april] = columnHeights(chart);
  expect(january).toBeGreaterThan(0);
  expect(february! / january!).toBeCloseTo(0.25);
  expect(april! / january!).toBeCloseTo(0.5);
  expect(chart.querySelector("svg")).not.toBeNull();
  // The picture is no stop of the Tab key: the table has the values for the keyboard.
  expect(chart.querySelector("[tabindex='0']")).toBeNull();
  // There is room for one value only, so the highest column has it.
  expect([...chart.querySelectorAll("[data-column-value]")].map((text) => text.textContent)).toEqual(["1,200"]);
});

test("a chart with room for every value writes them all, and starts at zero without a zero in them", async () => {
  render(<ColumnChart items={MONTHS.slice(0, 2)} format={count} />);
  const chart = screen.getByRole("img");
  await waitFor(
    () =>
      expect([...chart.querySelectorAll("[data-column-value]")].map((text) => text.textContent)).toEqual([
        "1,200",
        "300",
      ]),
    { timeout: 5000 },
  );
  const [january, february] = columnHeights(chart);
  expect(february! / january!).toBeCloseTo(0.25);
});

const months = (...values: (number | null)[]) =>
  values.map((value, i) => ({ label: `Month ${i + 1}`, short: String(i + 1), value }));

test.each<[string, number[], string[]]>([
  ["one highest column has", [2, 1, 1, 1, 1, 1, 3], ["3"]],
  ["two equal highest columns have", [3, 1, 1, 1, 1, 1, 3], ["3", "3"]],
  ["two equal highest columns without room for both have", [1200, 1200, 1, 1, 1, 1, 1], ["1,200"]],
])("in a chart with many columns, %s the number", async (_, values, numbers) => {
  const { container } = render(<ColumnChart items={months(...values)} format={count} />);
  await waitFor(() => expect(columnHeights(container)).toHaveLength(7), { timeout: 5000 });
  const texts = [...container.querySelectorAll("[data-column-value]")];
  expect(texts.map((text) => text.textContent)).toEqual(numbers);
  expect(new Set(texts.map((text) => text.getAttribute("x"))).size).toBe(numbers.length);
});

test.each([3, 4, 5, 7, 10, 12, 16])("%i equal columns of 24 never read as 242424", async (columns) => {
  const { container } = render(<ColumnChart items={months(...Array<number>(columns).fill(24))} format={count} />);
  await waitFor(() => expect(columnHeights(container)).toHaveLength(columns), { timeout: 5000 });
  const places = [...container.querySelectorAll("[data-column-value]")].map((text) => Number(text.getAttribute("x")));
  const character = 0.75 * 0.6 * 16; // about, in pixels
  for (const [i, place] of places.slice(1).entries()) expect(place - places[i]!).toBeGreaterThanOrEqual(3 * character);
});

// Up to 24, because the chart has only 100 pixels here. In a browser it grows with the text.
test.each([16, 24])("with text of %i pixels, the names of the months stand under the 0 of the other axis", async (size) => {
  document.documentElement.style.fontSize = `${size}px`;
  onTestFinished(() => void document.documentElement.style.removeProperty("font-size"));
  const { container } = render(<ColumnChart items={months(3, 1)} format={count} />);
  const heightOf = (axis: string) =>
    Number(container.querySelector(`.recharts-${axis}-tick-labels text`)!.getAttribute("y"));
  await waitFor(() => expect(columnHeights(container)).toHaveLength(2), { timeout: 5000 });
  // The middle of the 0 is at its height, and the name starts at its own. The text has 0.75 of the normal size.
  expect(heightOf("xAxis") - heightOf("yAxis")).toBeGreaterThan((0.75 * size) / 2);
});

test.each<[string, (number | null)[], string]>([
  ["one highest and one lowest", [3, 1, 2], "Highest: Month 1, 3. Lowest: Month 2, 1."],
  ["equal values at both ends", [3, 0, 3, 0, 1], "Highest: Month 1 and Month 3, 3. Lowest: Month 2 and Month 4, 0."],
  ["many equal values", [5, 0, 0, 0, 0], "Highest: Month 1, 5. Lowest: 4 columns, 0."],
  ["the same value everywhere", [0, 0, 0], "All have the same value: 0."],
  ["one column", [7], "The only value: Month 1, 7."],
  ["a hidden value", [3, null, 1], "Hidden: Month 2. Highest: Month 1, 3. Lowest: Month 3, 1."],
  ["a hidden value and equal others", [2, null, 2], "Hidden: Month 2. The others have the same value: 2."],
  ["many hidden values", [null, null, null, null, 6], "Hidden: 4 columns. The only value: Month 5, 6."],
  ["only hidden values", [null, null], "Hidden: Month 1 and Month 2."],
])("the words for a column chart with %s", (_, values, words) => {
  render(<ColumnChart items={months(...values)} format={count} noValue="Hidden" />);
  const columns = values.length === 1 ? "1 column" : `${values.length} columns`;
  expect(screen.getByRole("img", { name: `Column chart with ${columns}. ${words}` })).toBeDefined();
});

/** The texts of the axis with the values, from the bottom up. */
async function axisOf(values: (number | null)[], format: (value: number) => string) {
  const { container, unmount } = render(<ColumnChart items={months(...values)} format={format} />);
  const ticks = () =>
    [...container.querySelectorAll(".recharts-yAxis-tick-labels text")].map((tick) => tick.textContent);
  await waitFor(() => expect(ticks()).not.toHaveLength(0), { timeout: 5000 });
  const found = ticks();
  unmount();
  return found;
}

test("the axis of small counts has each whole number once, and shares keep their steps", async () => {
  expect(await axisOf([2, 1, 0], count)).toEqual(["0", "1", "2"]);
  expect(await axisOf([1, 0], count)).toEqual(["0", "1"]);
  expect(await axisOf([0, 0], count)).toEqual(["0", "1"]);
  expect(await axisOf([3, null], count)).toEqual(["0", "1", "2", "3"]);
  for (const highest of [4, 5, 7, 11, 1200]) {
    // The steps are equal as they are written. With steps of 1.5, the axis would read 0, 2, 3, 5, 6.
    const ticks = (await axisOf([highest, 1], count)).map((tick) => Number(tick!.replace(",", "")));
    const steps = ticks.slice(1).map((tick, i) => tick - ticks[i]!);
    expect(new Set(steps).size, `${highest}: ${ticks.join(" ")}`).toBe(1);
  }
  const shares = await axisOf([0.02, 0.01], percent);
  expect(new Set(shares).size, shares.join(" ")).toBe(shares.length);
  expect(shares.length).toBeGreaterThan(2);
});

test("a column without a value has a mark of its own, and its month stays on the axis", async () => {
  const { container } = render(<ColumnChart items={months(3, null, 1)} format={count} noValue="Hidden" />);
  await waitFor(() => expect(columnHeights(container)).toHaveLength(2), { timeout: 5000 });
  expect(container.querySelectorAll("[data-no-value]")).toHaveLength(1);
  expect(screen.getByText("Hidden")).toBeDefined(); // what the mark means
  const names = [...container.querySelectorAll(".recharts-xAxis-tick-labels text")];
  expect(names.map((name) => name.textContent)).toEqual(["1", "2", "3"]);
  // No number on it, also not a zero.
  expect([...container.querySelectorAll("[data-column-value]")].map((text) => text.textContent)).toEqual(["3", "1"]);
});

test("a chart where every value is known does not explain a mark that is not there", async () => {
  const { container } = render(<ColumnChart items={months(3, 1)} format={count} noValue="Hidden" />);
  await waitFor(() => expect(columnHeights(container)).toHaveLength(2), { timeout: 5000 });
  expect(container.querySelector("[data-no-value]")).toBeNull();
  expect(screen.queryByText("Hidden")).toBeNull();
});
