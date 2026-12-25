import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import type { Indicator } from "../../services/shared-types";
import { IndicatorCard } from "./IndicatorCard";

const distance: Indicator = {
  key: "distance",
  label: "Distance",
  available: true,
  value: 3.24,
  unit: "km",
  plain: "The length of this route on mapped roads.",
  why: "We added up every street on the route.",
  evidence: {
    source: "OpenStreetMap",
    collected_on: "2026-12-01",
    coverage: 0.86,
    level: "high",
    note: "Some footpaths are not mapped.",
  },
};

const reports: Indicator = {
  ...distance,
  key: "reports",
  label: "Community reports",
  available: false,
  value: null,
  unit: "reports",
  plain: "No local reports yet. That does not mean lower risk.",
  why: "SheRoute shows this only when enough reports have been approved.",
  evidence: { source: "SheRoute community reports", collected_on: null, coverage: 0.03, level: "low", note: "" },
};

test("an available indicator shows its value, unit, meaning and evidence", () => {
  const { container } = render(<IndicatorCard indicator={distance} />);
  expect(screen.getByRole("heading").textContent).toBe("Distance");
  expect(container.textContent).toContain("3.2 km");
  expect(screen.getByText("The length of this route on mapped roads.")).toBeDefined();
  expect(container.textContent).toContain("High data coverage, 86%");
});

test.each([
  [0, "%", "0%"],
  [1234, "reports", "1,234 reports"],
  [0.04, "km", "0.04 km"],
  [12, null, "12"],
])("the value %s with unit %s reads %s", (value, unit, text) => {
  const { container } = render(<IndicatorCard indicator={{ ...distance, value, unit }} />);
  expect(container.textContent).toContain(`Distance${text}The length of this route`);
});

test.each([null, 0, 7])("an unavailable indicator shows the reason and no number (value %s)", (value) => {
  const { container } = render(<IndicatorCard indicator={{ ...reports, value }} />);
  expect(screen.getByText("Not available")).toBeDefined();
  expect(screen.getByText("No local reports yet. That does not mean lower risk.")).toBeDefined();
  expect(screen.getByText("SheRoute shows this only when enough reports have been approved.")).toBeDefined();
  expect(container.textContent).not.toMatch(/\d/);
});

test("an available indicator without a number still counts as available", () => {
  const { container } = render(<IndicatorCard indicator={{ ...distance, value: null }} />);
  expect(container.textContent).toContain("DistanceThe length of this route");
});

test("the why button answers what, why and how complete the data is", async () => {
  render(<IndicatorCard indicator={distance} />);
  await userEvent.click(screen.getByRole("button", { name: "Why am I seeing this? Distance" }));
  const dialog = within(screen.getByRole("dialog", { name: "Distance" }));
  expect(dialog.getByText("The length of this route on mapped roads.")).toBeDefined();
  expect(dialog.getByText("We added up every street on the route.")).toBeDefined();
  expect(dialog.getByText("OpenStreetMap")).toBeDefined();
  expect(dialog.getByText("1 December 2026")).toBeDefined();
});
