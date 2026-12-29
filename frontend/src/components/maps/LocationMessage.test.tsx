import { render, screen } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import type { LocationStatus } from "../../hooks/useLocation";
import { LocationMessage } from "./LocationMessage";

const NEXT = "Search for a place instead.";

function textFor(status: LocationStatus, accuracy: number | null = null, foundAt = Date.now()) {
  const found = status === "ok" ? { point: { lat: 53.8, lon: -1.55 }, foundAt } : { point: null, foundAt: null };
  render(<LocationMessage location={{ status, accuracy, ...found }}>{NEXT}</LocationMessage>);
  return screen.getByRole("status").textContent!;
}

test.each([
  ["denied", /does not share your position with SheRoute.*settings of your browser/],
  ["unavailable", /could not be found, or it took too long.*try again/],
  ["outside_area", /outside Leeds.*not kept/],
] as const)("%s: it says what happened, and the page says what to do instead", (status, words) => {
  const text = textFor(status);
  expect(text).toMatch(words);
  expect(text).toMatch(new RegExp(`${NEXT}$`));
});

test("a rough position says how rough it is, with the next step of the page", () => {
  expect(textFor("ok", 3400)).toBe(`Your device knows your position only to about 3.4 km. ${NEXT}`);
});

test("a good position needs no next step", () => {
  expect(textFor("ok", 40)).toBe("Your position was found.");
});

test.each([
  [40, "Your position was found at 04:21, and you may be somewhere else now. Press “Use my location” to look again."],
  [
    3400,
    "Your position was found at 04:21, but only to about 3.4 km, and you may be somewhere else now. " +
      `Press “Use my location” to look again. ${NEXT}`,
  ],
])("an old position (%i m) says when it was found, how rough it is and how to look again", (accuracy, words) => {
  vi.useFakeTimers({ now: Date.parse("2026-12-14T12:21:00Z"), toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  expect(textFor("ok", accuracy, Date.parse("2026-12-14T04:21:00Z"))).toBe(words);
});

test("while the browser asks, she knows where to look", () => {
  expect(textFor("asking")).toBe("Your browser may ask for your permission.");
});

test("before the first press there is nothing to say, but the place for it is there for screen readers", () => {
  expect(textFor("idle")).toBe("");
});
