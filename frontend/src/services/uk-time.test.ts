import { execFileSync } from "node:child_process";

import { expect, test } from "vitest";

import { dayOf, duration, nextTime, timeOf, whenOf } from "./uk-time";

// 18:05 on Friday 25 December 2026 in the UK (GMT).
const NOW = Date.parse("2026-12-25T18:05:00Z");
const at = (text: string) => Date.parse(text);

test("times are those of Leeds", () => {
  expect(timeOf("2026-12-25T18:05:00Z")).toBe("18:05");
  expect(timeOf(at("2026-12-26T00:30:00Z"))).toBe("00:30");
});

test.each([
  ["2026-12-25T23:59:00Z", "today, Friday 25 December"],
  ["2026-12-26T00:00:00Z", "tomorrow, Saturday 26 December"],
  ["2026-12-24T23:59:00Z", "yesterday, Thursday 24 December"],
  ["2026-12-28T10:00:00Z", "Monday 28 December"],
])("%s is %s", (time, day) => {
  expect(dayOf(time, NOW)).toBe(day);
});

test("a short time only says the day when it is not today", () => {
  expect(whenOf("2026-12-25T07:10:00Z", NOW)).toBe("07:10");
  expect(whenOf("2026-12-24T23:30:00Z", NOW)).toBe("23:30 yesterday");
  expect(whenOf("2026-12-26T00:10:00Z", NOW)).toBe("00:10 tomorrow");
  expect(whenOf("2026-12-22T07:10:00Z", NOW)).toBe("07:10 on Tuesday 22 December");
});

test.each([
  ["18:30", "2026-12-25T18:30:00Z"], // later today
  ["00:30", "2026-12-26T00:30:00Z"], // after midnight is the next day
  ["18:05", "2026-12-26T18:05:00Z"], // this very minute has begun already
  ["03:00", "2026-12-26T03:00:00Z"],
])("the next %s is %s", (typed, expected) => {
  expect(new Date(nextTime(typed, NOW)).toISOString()).toBe(expected.replace("Z", ".000Z"));
});

test("the next time is never more than 24 hours away", () => {
  for (let minute = 0; minute < 24 * 60; minute += 7) {
    const typed = [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
    const away = nextTime(typed, NOW + 12_345) - (NOW + 12_345);
    expect(away).toBeGreaterThan(0);
    expect(away).toBeLessThanOrEqual(24 * 3_600_000);
  }
});

test.each([
  [30_000, "less than a minute"],
  [60_000, "1 minute"],
  [25 * 60_000 + 59_000, "25 minutes"],
  [3_600_000, "1 hour"],
  [2 * 3_600_000 + 61_000, "2 hours 1 minute"],
])("%i ms is %s", (ms, text) => {
  expect(duration(ms)).toBe(text);
});

// Not UTC, because in December that is the time in Leeds.
test.each(["America/Los_Angeles", "Pacific/Auckland", "Asia/Tokyo"])("a phone that is set to %s shows the same", (TZ) => {
  const code = `
    import { dayOf, nextTime, timeOf } from "./src/services/uk-time.ts";
    const next = nextTime("00:30", ${NOW});
    console.log(new Date(${NOW}).getHours(), timeOf(${NOW}), new Date(next).toISOString(), dayOf(next, ${NOW}));`;
  const output = execFileSync("node", ["--input-type=module", "-e", code], { env: { ...process.env, TZ }, encoding: "utf8" });
  expect(output).toContain("18:05 2026-12-26T00:30:00.000Z tomorrow, Saturday 26 December");
  expect(output).not.toMatch(/^18 /); // the zone was in use
});
