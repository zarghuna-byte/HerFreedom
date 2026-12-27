/** Calendar and clock formatting for the UK, including British Summer Time changes. */

type Time = string | number;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const timeZone = "Europe/London";
const local = new Intl.DateTimeFormat("en-GB", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23", timeZone,
});
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone });

/** "18:05" */
export const timeOf = (time: Time) => clock.format(new Date(time));

function parts(time: number): Record<string, number> {
  return Object.fromEntries(local.formatToParts(new Date(time)).filter(({ type }) => type !== "literal").map(({ type, value }) => [type, Number(value)]));
}

function ordinal(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY);
}

/** "today", "tomorrow" or "yesterday", and nothing for any other day. */
function nearDay(time: Time, now: number): string | undefined {
  const one = parts(new Date(time).getTime());
  const two = parts(now);
  return ["yesterday", "today", "tomorrow"][ordinal(one.year!, one.month!, one.day!) - ordinal(two.year!, two.month!, two.day!) + 1];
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

function localInstant(year: number, month: number, day: number, hour: number, minute: number): number {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  // Correct the UTC guess against the date parts actually displayed in London. This handles GMT/BST
  // without persisting a fixed offset that goes wrong when the clocks change.
  for (let attempt = 0; attempt < 3; attempt++) {
    const actual = parts(guess);
    const shown = Date.UTC(actual.year!, actual.month! - 1, actual.day!, actual.hour!, actual.minute!, actual.second!);
    guess += target - shown;
  }
  return guess;
}

/** The next moment when a UK clock shows `typed` ("18:05"), at most 24 hours from now. */
export function nextTime(typed: string, now: number): number {
  const [hours, minutes] = typed.split(":").map(Number) as [number, number];
  const today = parts(now);
  let next = localInstant(today.year!, today.month!, today.day!, hours, minutes);
  if (next <= now) {
    const tomorrow = new Date(Date.UTC(today.year!, today.month! - 1, today.day! + 1));
    next = localInstant(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), hours, minutes);
  }
  return next;
}

/** "2 hours 1 minute" */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  const parts = [count(Math.floor(minutes / 60), "hour"), count(minutes % 60, "minute")].filter(Boolean);
  return parts.join(" ") || "less than a minute";
}

const count = (n: number, unit: string) => (n === 0 ? "" : `${n} ${unit}${n === 1 ? "" : "s"}`);
