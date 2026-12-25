import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { App } from "./App";

test("shows the name and the tagline", () => {
  render(<App />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("SheRoute");
  expect(screen.getByText("Your journey. Your choices. Your safety.")).toBeDefined();
});
