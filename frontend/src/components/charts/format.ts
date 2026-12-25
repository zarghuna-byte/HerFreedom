/** How charts and tables write their numbers. */

const WHOLE = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

export const count = (value: number) => WHOLE.format(value);

/** A share from 0 to 1. A little is never written as nothing, and almost all never as all. */
export function percent(share: number): string {
  if (share > 0 && share < 0.0005) return "under 0.1%";
  if (share < 1 && share >= 0.9995) return "over 99.9%";
  return `${Number((share * 100).toFixed(1))}%`;
}
