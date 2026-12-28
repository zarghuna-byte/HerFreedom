import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { comeBackToTheTab } from "../test-utils";
import { useEarlierTime } from "./useEarlierTime";

const FOUND = Date.parse("2026-12-14T18:50:00Z"); // 23:50 in Leeds
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ now: FOUND });
  return () => void vi.useRealTimers();
});

const pass = (minutes: number) => act(() => vi.advanceTimersByTime(minutes * MINUTE));

test("a position is hers for 10 minutes, and after that it has a time, while the page stays open", () => {
  const { result } = renderHook(() => useEarlierTime(FOUND));
  pass(9.9);
  expect(result.current).toBeNull();
  pass(0.1);
  expect(result.current).toBe("18:50"); // it is still the same day in Leeds
});

test("the day goes with it when it was not today", () => {
  const { result } = renderHook(() => useEarlierTime(FOUND - 60 * MINUTE));
  expect(result.current).toBe("17:50");
  pass(24 * 60);
  expect(result.current).toBe("17:50 yesterday");
  pass(24 * 60);
  expect(result.current).toBe("17:50 on Monday 14 December");
});

test("it is right as soon as she comes back, although the browser stops the timers of a tab in the background", async () => {
  const { result } = renderHook(() => useEarlierTime(FOUND));
  vi.setSystemTime(FOUND + 8 * 60 * MINUTE);
  expect(result.current).toBeNull();
  await comeBackToTheTab();
  expect(result.current).toBe("18:50 yesterday");
});

test("a point that no device found has no time", () => {
  const { result } = renderHook(() => useEarlierTime(null));
  pass(60);
  expect(result.current).toBeNull();
});
