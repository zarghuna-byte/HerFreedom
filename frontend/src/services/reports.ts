import type { components } from "./api-types";

export type PublicReport = components["schemas"]["PublicReport"];
export type Category = PublicReport["category"];
export type TimeBand = PublicReport["time_band"];

/** The words for each category. `hint` helps to choose the right one. */
export const CATEGORIES: Record<Category, { label: string; hint: string }> = {
  poor_lighting: { label: "Poor lighting", hint: "Street lamps that are broken, missing or too weak." },
  pedestrian_infrastructure: {
    label: "Walkways and crossings",
    hint: "No walkway, a blocked or broken one, or a road that is hard to cross.",
  },
  street_harassment: {
    label: "Street harassment",
    hint: "Comments, staring, following, touching or anything else that you did not want.",
  },
  concerning_conditions: { label: "Worrying conditions", hint: "Something about the place made you uneasy." },
  broken_facility: { label: "Something broken", hint: "For example a bus shelter, a public toilet or a railing." },
  other: { label: "Something else", hint: "Another problem in a street or a public place." },
};

/** These are public only when a cell holds three or more. The same list as `SENSITIVE` in the backend, a test compares them. */
const SENSITIVE: Category[] = ["street_harassment", "concerning_conditions"];

export const isSensitive = (category: Category) => SENSITIVE.includes(category);

export const TIME_BANDS: Record<TimeBand, { label: string; hours: string }> = {
  morning: { label: "Morning", hours: "5:00 to 12:00" },
  afternoon: { label: "Afternoon", hours: "12:00 to 17:00" },
  evening: { label: "Evening", hours: "17:00 to 21:00" },
  night: { label: "Night", hours: "21:00 to 5:00" },
};

export const VERIFICATION: Record<PublicReport["verification"], { label: string; meaning: string }> = {
  verified: { label: "Verified", meaning: "A moderator checked it against a second source." },
  unverified: { label: "Unverified", meaning: "It passed moderation without an independent check." },
};

/** In place of a zero, which would look like good news. */
export const NO_REPORT = "No public report";

// A date without a time is read as UTC, so it is also written as UTC.
const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** "January 2026", from a month or a day. */
export const monthInWords = (isoDate: string) => month.format(new Date(isoDate));

/** "14 January 2026" */
export const dayInWords = (isoDate: string) => day.format(new Date(isoDate));

/** `["evening", ...]` and such, with the type of the keys. */
export const keysOf = <Key extends string>(words: Record<Key, unknown>) => Object.keys(words) as Key[];
