import type { Category, TimeBand } from "../../services/reports";

/** What she chose. An empty text means "any". Months are `YYYY-MM`. */
export type Filters = { category: Category | ""; from: string; to: string; timeBand: TimeBand | "" };

export const NO_FILTERS: Filters = { category: "", from: "", to: "", timeBand: "" };

/** The query of a request for reports or groups, with its question mark. The API counts dates as whole months. */
export function reportsQuery({ category, from, to, timeBand }: Filters): string {
  const query = new URLSearchParams();
  if (category) query.set("category", category);
  if (from) query.set("date_from", `${from}-01`);
  if (to) query.set("date_to", `${to}-01`);
  if (timeBand) query.set("time_band", timeBand);
  return query.size > 0 ? `?${query}` : "";
}

const inPeshawar = new Intl.DateTimeFormat("en", { timeZone: "Asia/Karachi", year: "numeric", month: "numeric" });

/** This month in Peshawar and those before it, the newest first. */
export function lastMonths(count: number): string[] {
  const today = inPeshawar.formatToParts(new Date());
  const part = (type: "year" | "month") => Number(today.find((one) => one.type === type)!.value);
  const [year, month] = [part("year"), part("month")];
  return Array.from({ length: count }, (_, back) => new Date(Date.UTC(year, month - 1 - back)).toISOString().slice(0, 7));
}
