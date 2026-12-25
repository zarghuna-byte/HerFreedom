/**
 * Written by hand to match `backend/schemas/common.py`, because no endpoint returns these yet.
 * Once `npm run gen:api` puts them in `api-types.ts`, point these names there.
 */

export type EvidenceLevel = "high" | "partial" | "low" | "none";

/** Where a result comes from and how complete its data is. */
export type Evidence = {
  source: string;
  collected_on: string | null; // YYYY-MM-DD
  coverage: number | null; // 0 to 1
  level: EvidenceLevel;
  note: string;
};

/** One result with its meaning, its reason and its evidence. */
export type Indicator = {
  key: string;
  label: string;
  available: boolean;
  value: number | null;
  unit: string | null;
  plain: string;
  why: string;
  evidence: Evidence;
};
