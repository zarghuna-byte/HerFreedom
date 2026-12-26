import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";

import type { ApiError } from "../../services/api";
import { ErrorState } from "./ErrorState";
import { timeOfCheck } from "./LastCheck";

type Query = Pick<
  UseQueryResult<unknown, ApiError>,
  "data" | "error" | "dataUpdatedAt" | "errorUpdateCount" | "isFetching" | "refetch"
>;
/** All that one place of the page shows, so that it has one message and one press asks for all of it. */
type Parts = { name: string; query: Query }[];

const listed = new Intl.ListFormat("en-GB"); // "reports and groups of reports"

/** Loaded before, but the last try to load it again failed. */
const oldOnes = (parts: Parts) =>
  parts.flatMap(({ name, query }) =>
    query.data !== undefined && query.error ? [{ name, query, error: query.error }] : [],
  );

/** Says from when old data is, and has "Try again". `where` is the place: "This list" or "The map". */
export function NotTheNewest({ parts, where }: { parts: Parts; where: string }) {
  const old = oldOnes(parts);
  if (old.length === 0 || old.some(({ query }) => query.isFetching)) return null;
  const oldest = Math.min(...old.map(({ query }) => query.dataUpdatedAt));
  return (
    <ErrorState
      // A new element, or a screen reader would not tell a second failure.
      key={old.reduce((sum, { query }) => sum + query.errorUpdateCount, 0)}
      title={`The newest ${listed.format(old.map(({ name }) => name))} did not load`}
      message={`${where} shows what it had at ${timeOfCheck(oldest)}. ${old[0]!.error.message}`}
      onRetry={() => old.forEach(({ query }) => void query.refetch())}
    />
  );
}

/**
 * What happens after "Try again", for the box with `role="status"` at a map. The same data can come again, and then
 * no other words change. Keep it in the box while nothing has failed, because it remembers what was old.
 */
export function LoadingTheNewest({ parts }: { parts: Parts }) {
  const old = oldOnes(parts);
  const names = old.map(({ name }) => name);
  const [last, setLast] = useState<{ old: string[]; came: string[] }>({ old: names, came: [] });
  if (names.join() !== last.old.join()) setLast({ old: names, came: last.old.filter((name) => !names.includes(name)) });

  const loading = old.filter(({ query }) => query.isFetching).map(({ name }) => name);
  // Only what is still in `parts`: a layer that she turned off is not old any more, but it did not load.
  const came = last.came.filter((name) => parts.some((part) => part.name === name && part.query.data !== undefined));
  return (
    <>
      {loading.length > 0 && <p>{`Loading the newest: ${loading.join(", ")}.`}</p>}
      {loading.length === 0 && came.length > 0 && (
        <p className="sr-only">{`The newest have loaded: ${came.join(", ")}.`}</p>
      )}
    </>
  );
}
