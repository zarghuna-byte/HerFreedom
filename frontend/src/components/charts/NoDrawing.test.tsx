import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { ChartFigure } from "./ChartFigure";
import type { ColumnChart as Chart } from "./ColumnChart";
import { count } from "./format";

const load = vi.fn<() => Promise<{ default: () => string }>>();

let ColumnChart: typeof Chart;
beforeEach(async () => {
  vi.resetModules(); // each test is a new visit, without a file from before
  vi.doMock("./ColumnDrawing", () => load());
  ({ ColumnChart } = await import("./ColumnChart"));
  load.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  const report = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the missing file
  return () => report.mockRestore();
});

const chart = (title = "Month") => (
  <ChartFigure title={title} about="Test" table={{ columns: ["Month", "Things"], rows: [["January", "5"]] }}>
    <ColumnChart items={[{ label: "January", short: "Jan", value: 5 }]} format={count} />
  </ChartFigure>
);

test("when the file of the drawing does not arrive, the figure says so and keeps its table", async () => {
  render(chart());
  expect(await screen.findByText(/This chart could not be loaded\. The table has the same numbers\./)).toBeDefined();
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", { name: "All numbers in a table: Month" })).toBeDefined();
});

test("another try asks for the file again, and keeps her place in the page", async () => {
  const user = userEvent.setup();
  render(chart());
  await user.click(await screen.findByRole("button", { name: "Load the chart again" }));
  expect(await screen.findByRole("button", { name: "Load the chart again" })).toBeDefined();

  load.mockResolvedValue({ default: () => "the drawing" });
  await user.click(screen.getByRole("button", { name: "Load the chart again" }));
  expect(await screen.findByText("the drawing")).toBeDefined();
  expect(screen.getByRole("img")).toBeDefined();
  expect(document.activeElement).not.toBe(document.body); // the button is gone
});

test("when the file does not arrive a second time, she also keeps her place in the page", async () => {
  const user = userEvent.setup();
  render(chart());
  await user.click(await screen.findByRole("button", { name: "Load the chart again" }));
  const again = await screen.findByRole("button", { name: "Load the chart again" });
  expect(load).toHaveBeenCalledTimes(2);
  expect(document.activeElement).not.toBe(document.body);
  await user.tab();
  expect(document.activeElement).toBe(again); // her place is directly before it
});

test("the next visit to the page also asks for a missing file again", async () => {
  const first = render(chart());
  await screen.findByRole("button", { name: "Load the chart again" });
  first.unmount();
  load.mockResolvedValue({ default: () => "the drawing" });
  render(chart());
  expect(await screen.findByText("the drawing")).toBeDefined();
});
