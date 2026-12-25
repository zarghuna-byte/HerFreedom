/** Times of day in Peshawar, whatever zone the phone is set to. Pakistan has no summer time. */

type Time = string | number;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const AHEAD_OF_UTC = 5 * 60 * MINUTE;

const timeZone = "Asia/Karachi";
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone });

/** "18:05" */
export const timeOf = (time: Time) => clock.format(new Date(time));

/** "today", "tomorrow" or "yesterday", and nothing for any other day. */
function nearDay(time: Time, now: number): string | undefined {
  const day = (ms: number) => Math.floor((ms + AHEAD_OF_UTC) / DAY);
  return ["yesterday", "today", "tomorrow"][day(new Date(time).getTime()) - day(now) + 1];
}

/** "tomorrow, Saturday 26 December" */
export const dayOf = (time: Time, now: number) =>
  [nearDay(time, now), date.format(new Date(time)).replace(",", "")].filter(Boolean).join(", ");

/** "18:05", or "18:05 yesterday" when it was not today. */
export function whenOf(time: Time, now: number): string {
  const day = nearDay(time, now);
  if (day === "today") return timeOf(time);
  return `${timeOf(time)} ${day ?? `on ${dayOf(time, now)}`}`;
}

/** The next moment when a clock in Peshawar shows `typed` ("18:05"), at most 24 hours from now. */
export function nextTime(typed: string, now: number): number {
  const [hours, minutes] = typed.split(":").map(Number) as [number, number];
  const midnight = Math.floor((now + AHEAD_OF_UTC) / DAY) * DAY - AHEAD_OF_UTC;
  const today = midnight + (hours * 60 + minutes) * MINUTE;
  return today > now ? today : today + DAY;
}

/** "2 hours 1 minute" */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  const parts = [count(Math.floor(minutes / 60), "hour"), count(minutes % 60, "minute")].filter(Boolean);
  return parts.join(" ") || "less than a minute";
}

const count = (n: number, unit: string) => (n === 0 ? "" : `${n} ${unit}${n === 1 ? "" : "s"}`);
