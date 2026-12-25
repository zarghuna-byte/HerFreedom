import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";

test("the error state announces the message and lets the user retry", async () => {
  const onRetry = vi.fn();
  render(<ErrorState message="We could not reach SheRoute." onRetry={onRetry} />);
  expect(screen.getByRole("alert").textContent).toContain("We could not reach SheRoute.");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledOnce();
});

test("the error state has a plain message of its own and no button when a retry cannot help", () => {
  render(<ErrorState />);
  expect(screen.getByRole("alert").textContent).toContain("Something went wrong. Please try again.");
  expect(screen.queryByRole("button")).toBeNull();
});

test("the empty state shows its text and action", () => {
  render(
    <EmptyState title="No reports yet" action={<button>Add a report</button>}>
      That does not mean lower risk.
    </EmptyState>,
  );
  expect(screen.getByText("No reports yet")).toBeDefined();
  expect(screen.getByText("That does not mean lower risk.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Add a report" })).toBeDefined();
});

test("the skeleton says once that something is loading", () => {
  render(<Skeleton label="Loading nearby places" lines={5} />);
  expect(screen.getByRole("status").textContent).toBe("Loading nearby places");
});
