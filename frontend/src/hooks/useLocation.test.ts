import { act, renderHook } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { stubGeolocation } from "../test-utils";
import { useLocation } from "./useLocation";

const PESHAWAR = { lat: 34.0, lon: 71.5 };

test("nothing is asked until the user presses the button", () => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  expect(result.current).toMatchObject({ point: null, status: "idle" });
  expect(browser.asked).not.toHaveBeenCalled();
});

test("the position arrives with how exact it is, and with its time", () => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  expect(result.current).toMatchObject({ point: null, foundAt: null, status: "asking" });
  act(() => browser.answer(PESHAWAR, 40));
  expect(result.current).toMatchObject({ point: PESHAWAR, accuracy: 40, foundAt: 1_000_000, status: "ok" });
  act(result.current.request);
  expect(result.current).toMatchObject({ point: null, foundAt: null, status: "asking" });
});

test.each([
  ["denied", 1],
  ["unavailable", 2],
  ["unavailable", 3], // the browser ran out of time
])("a failure becomes %s (browser code %i), and a second press can still work", (status, code) => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  act(() => browser.fail(code));
  expect(result.current).toMatchObject({ point: null, status });

  act(result.current.request);
  act(() => browser.answer(PESHAWAR));
  expect(result.current).toMatchObject({ point: PESHAWAR, status: "ok" });
});

test("a position outside Peshawar is not kept", () => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  act(() => browser.answer({ lat: 33.6844, lon: 73.0479 }));
  expect(result.current.status).toBe("outside_area");
  expect(JSON.stringify(result.current)).not.toMatch(/33\.68|73\.04/);
});

test("a browser that cannot tell the position is unavailable", () => {
  const { result } = renderHook(() => useLocation()); // jsdom has no geolocation
  act(result.current.request);
  expect(result.current.status).toBe("unavailable");
});

test("no answer at all ends too, and an answer after that is ignored", () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  expect(browser.asked.mock.calls[0]![2]!.timeout).toBeLessThanOrEqual(20_000);

  // The limit of the browser does not run while its question is open, so there is a second one.
  act(() => void vi.advanceTimersByTime(60_000));
  expect(result.current.status).toBe("unavailable");
  act(() => browser.answer(PESHAWAR));
  expect(result.current).toMatchObject({ point: null, status: "unavailable" });
});

test("a second press while the browser is asking starts again, and only the last answer counts", () => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  act(result.current.request);
  expect(browser.asked).toHaveBeenCalledTimes(2);
  act(() => browser.fail(1, 0));
  expect(result.current.status).toBe("asking");
  act(() => browser.answer(PESHAWAR, 10, 1));
  expect(result.current.status).toBe("ok");
});

test("there is a position only while the status is ok", () => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  act(() => browser.answer(PESHAWAR));
  act(result.current.request);
  expect(result.current).toMatchObject({ point: null, accuracy: null, status: "asking" });
  act(() => browser.fail(2));
  expect(result.current).toMatchObject({ point: null, accuracy: null, status: "unavailable" });
});

test("the browser is asked for its most exact position", () => {
  const browser = stubGeolocation();
  const { result } = renderHook(() => useLocation());
  act(result.current.request);
  expect(browser.asked.mock.calls[0]![2]!.enableHighAccuracy).toBe(true);
});
