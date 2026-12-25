import { render, screen } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { ChartFigure } from "./ChartFigure";
import { ColumnChart } from "./ColumnChart";
import { count } from "./format";

vi.mock("./ColumnDrawing", () => Promise.reject(new TypeError("Failed to fetch")));

test("when the file of the drawing does not arrive, the figure says so and keeps its table", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  onTestFinished(() => report.mockRestore());
  render(
    <ChartFigure title="Month" about="Test" table={{ columns: ["Month", "Things"], rows: [["January", "5"]] }}>
      <ColumnChart items={[{ label: "January", short: "Jan", value: 5 }]} format={count} />
    </ChartFigure>,
  );
  expect(await screen.findByText("This chart could not be loaded. The table has the same numbers.")).toBeDefined();
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", { name: "All numbers in a table: Month" })).toBeDefined();
});
