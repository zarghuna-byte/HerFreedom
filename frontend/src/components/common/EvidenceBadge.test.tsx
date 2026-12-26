import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import type { Evidence } from "../../services/shared-types";
import { EvidenceBadge, EvidenceDetails } from "./EvidenceBadge";

const evidence: Evidence = {
  source: "OpenStreetMap",
  collected_on: "2026-12-01",
  coverage: 0.86,
  level: "high",
  note: "Some footpaths are not mapped.",
};

test.each([
  ["high", 0.86, "High data coverage, 86%"],
  ["partial", 0.799, "Partial data coverage, 79%"],
  ["low", 0.004, "Low data coverage, under 1%"],
  ["high", 0.999, "High data coverage, 99%"],
  ["high", 1, "High data coverage, 100%"],
  ["none", 0, "No data yet"],
  ["none", null, "Data coverage not known"],
] as const)("%s with coverage %s reads %s", (level, coverage, text) => {
  const { container } = render(<EvidenceBadge evidence={{ ...evidence, level, coverage }} />);
  expect(container.textContent).toBe(text);
});

test("the details give the source, the collection date and the note", () => {
  render(<EvidenceDetails evidence={evidence} />);
  expect(screen.getByText("OpenStreetMap")).toBeDefined();
  expect(screen.getByText("1 December 2026")).toBeDefined();
  expect(screen.getByText("Some footpaths are not mapped.")).toBeDefined();
});

test("a missing collection date is stated", () => {
  render(<EvidenceDetails evidence={{ ...evidence, collected_on: null }} />);
  expect(screen.getByText("Date not known")).toBeDefined();
});

test("without a collection date, the period is shown where the page knows it", () => {
  const { rerender } = render(<EvidenceDetails evidence={{ ...evidence, collected_on: null }} period="2021 to 2025" />);
  expect(screen.getByText("Collected").nextElementSibling!.textContent).toBe("2021 to 2025");
  rerender(<EvidenceDetails evidence={evidence} period="2021 to 2025" />);
  expect(screen.getByText("Collected").nextElementSibling!.textContent).toBe("1 December 2026");
});
