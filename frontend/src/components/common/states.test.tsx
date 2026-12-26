import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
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

type PartProps = { failed: boolean; headingGoesToo?: boolean; ownPlace?: boolean };

/** A page with one part that loads again. */
function Page({ failed, headingGoesToo = false, ownPlace = false }: PartProps) {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (ownPlace && !failed && document.activeElement === document.body) notice.current!.focus();
  }, [ownPlace, failed]);
  return (
    <>
      <h1>The page</h1>
      <button>Another button</button>
      {(failed || !headingGoesToo) && <h2>The part</h2>}
      {failed ? <ErrorState onRetry={() => {}} /> : <Skeleton label="Loading the part" />}
      <p ref={notice} tabIndex={-1}>
        The place that the page chooses
      </p>
      <h2>The next part</h2>
    </>
  );
}

const retryButton = () => screen.getByRole("button", { name: "Try again" });
const nextTask = () => act(() => new Promise((resolve) => setTimeout(resolve))); // the focus has moved by then

test.each<[string, Omit<PartProps, "failed">, string]>([
  ["the heading above it", {}, "The part"],
  ["the heading before that one, when both are gone", { headingGoesToo: true }, "The page"],
  ["the place that the page chooses, when it chooses one", { ownPlace: true }, "The place that the page chooses"],
])("when “Try again” goes away with the focus, the focus goes to %s", async (_, page, place) => {
  const { rerender } = render(<Page {...page} failed />);
  retryButton().focus();
  rerender(<Page {...page} failed={false} />);
  await nextTask();
  expect(document.activeElement!.textContent).toBe(place);
});

test("when “Try again” goes away without the focus, the focus stays where it is", async () => {
  const { rerender } = render(<Page failed />);
  const other = screen.getByRole("button", { name: "Another button" });
  for (const place of [other, document.body]) {
    rerender(<Page failed />);
    if (place === other) other.focus();
    else other.blur();
    rerender(<Page failed={false} />);
    await nextTask();
    expect(document.activeElement).toBe(place);
  }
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
