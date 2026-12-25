import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { BarList } from "./BarList";
import { ChartFigure } from "./ChartFigure";
import { ColumnChart } from "./ColumnChart";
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
  expect(percent(1)).toBe("100%");
  expect(percent(0)).toBe("0%");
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
  // A wide table scrolls by itself, also with the keyboard.
  expect(figure.getByRole("region", { name: "Month. Things counted in the test" }).tabIndex).toBe(0);

  await user.click(button);
  expect(figure.queryByRole("table")).toBeNull();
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
  expect(screen.getByRole("listitem").textContent).toBe("Bus Unusual records 20% All records 5%");
  expect(widths()).toEqual(["100%", "25%"]);
});

test("a second value that is missing is left out, and not written as zero", () => {
  render(
    <BarList
      items={[{ label: "Fog", value: 4 }]}
      names={{ value: "Unusual records", compareWith: "All records" }}
      format={String}
    />,
  );
  expect(screen.getByRole("listitem").textContent).toBe("Fog Unusual records 4 ");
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
