import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import { serverNow } from "./clock";

const PHONE = Date.parse("2026-12-25T12:00:00Z");

async function replyWith(headers: Record<string, string>) {
  vi.stubGlobal("fetch", async () => Response.json({}, { headers }));
  await api.get("/api/trips/current");
}

beforeEach(() => void vi.useFakeTimers({ now: PHONE, toFake: ["Date"] }));
afterEach(async () => {
  await replyWith({ Date: new Date().toUTCString(), "Cache-Control": "no-store" });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("before any reply, the time is the one of the device", () => {
  expect(serverNow()).toBe(PHONE);
});

test("each reply corrects a device whose clock is wrong", async () => {
  await replyWith({ Date: "Fri, 25 Dec 2026 13:05:00 GMT", "Cache-Control": "no-store" });
  expect(new Date(serverNow()).toISOString()).toBe("2026-12-25T13:05:00.000Z");
  vi.setSystemTime(PHONE + 60_000);
  expect(new Date(serverNow()).toISOString()).toBe("2026-12-25T13:06:00.000Z");

  vi.setSystemTime(PHONE + 7_200_000); // she corrects the clock by hand
  await replyWith({ Date: "Fri, 25 Dec 2026 13:07:00 GMT", "Cache-Control": "no-store" });
  expect(new Date(serverNow()).toISOString()).toBe("2026-12-25T13:07:00.000Z");
});

test("a reply that the browser kept, or that says no time, changes nothing", async () => {
  await replyWith({ Date: "Fri, 25 Dec 2026 02:00:00 GMT", "Cache-Control": "public, max-age=3600" });
  await replyWith({ "Cache-Control": "no-store" });
  await replyWith({ Date: "soon", "Cache-Control": "no-store" });
  expect(serverNow()).toBe(PHONE);
});
