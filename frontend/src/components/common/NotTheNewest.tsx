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
  // It waits for all of them, or a second message would repeat the first when they fail one after the other.
  if (old.length === 0 || parts.some(({ query }) => query.isFetching)) return null;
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

/** What loads after "Try again", for the box with `role="status"` at a map. */
export function LoadingTheNewest({ parts }: { parts: Parts }) {
  const loading = oldOnes(parts).filter(({ query }) => query.isFetching);
  return loading.length > 0 && <p>{`Loading the newest: ${loading.map(({ name }) => name).join(", ")}.`}</p>;
}

/**
 * Tells a screen reader that old data is new again. The same data can come, and then no other words change. It stands
 * outside of every other `role="status"`, or the news would be read again with each later change there. Keep it on the
 * page while nothing has failed, because it remembers what was old.
 */
export function NewestHaveLoaded({ parts }: { parts: Parts }) {
  const old = oldOnes(parts);
  const now = {
    all: parts.map(({ name }) => name).join(),
    old: old.map(({ name }) => name),
    isLoading: old.some(({ query }) => query.isFetching),
  };
  const [last, setLast] = useState<typeof now & { came: string[] }>({ ...now, came: [] });
  if (now.all !== last.all) {
    // She turned a layer on or off. One that is off is not old any more, but it did not load.
    setLast({ ...now, came: [] });
  } else if (now.old.join() !== last.old.join() || now.isLoading !== last.isLoading) {
    // What came while the others still loaded is told together with them.
    const before = last.isLoading ? [...last.came, ...last.old] : last.old;
    setLast({ ...now, came: before.filter((name) => !now.old.includes(name)) });
  }

  const came = parts.filter(({ name, query }) => last.came.includes(name) && query.data !== undefined);
  return (
    <p role="status" className="sr-only">
      {!now.isLoading && came.length > 0 && `The newest have loaded: ${came.map(({ name }) => name).join(", ")}.`}
    </p>
  );
}
