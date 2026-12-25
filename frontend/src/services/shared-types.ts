import type { components } from "./api-types";

/** Where a result comes from and how complete its data is. */
export type Evidence = components["schemas"]["Evidence"];
export type EvidenceLevel = Evidence["level"];

/**
 * One result with its meaning, its reason and its evidence. Written by hand to match `backend/schemas/common.py`,
 * because no endpoint returns it yet. Once `npm run gen:api` puts it in `api-types.ts`, point this name there.
 */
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
