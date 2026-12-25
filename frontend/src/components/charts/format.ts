/** How charts and tables write their numbers, and what they say without one. */

const WHOLE = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

export const count = (value: number) => WHOLE.format(value);

/** A share from 0 to 1, with one decimal. A little is never written as nothing, and almost all never as all. */
export function percent(share: number): string {
  if (share > 0 && share < 0.0005) return "under 0.1%";
  if (share < 1 && share >= 0.9995) return "over 99.9%";
  return `${(share * 100).toFixed(1)}%`;
}

/** For a value that is missing. A page can use another word, such as "Hidden". */
export const NOT_KNOWN = "Not known";

/** For a chart or a table without anything in it. A page can say more. */
export const NOTHING = "There is nothing to show here.";
