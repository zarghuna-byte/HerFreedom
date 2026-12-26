import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";

import type { ApiError } from "../../services/api";
import { ErrorState } from "./ErrorState";
import { timeOfCheck } from "./LastCheck";

type Query = Pick<
  UseQueryResult<unknown, ApiError>,
  "data" | "error" | "dataUpdatedAt" | "errorUpdateCount" | "isFetching" | "refetch"
>;

type NotTheNewestProps = {
  /** All that one place of the page shows, so that it has one message and one press asks for all of it. */
  parts: { name: string; query: Query }[];
  /** The place: "This list" or "The map". */
  where: string;
};

const listed = new Intl.ListFormat("en-GB"); // "reports and groups of reports"

/**
 * For data that is still on the page although the last try to load it again failed. Says from when it is and has "Try
 * again". Keep it on the page while nothing has failed: a screen reader hears only words that change.
 */
export function NotTheNewest({ parts, where }: NotTheNewestProps) {
  const old = parts.flatMap(({ name, query }) =>
    query.data !== undefined && query.error ? [{ name, query, error: query.error }] : [],
  );
  const names = listed.format(old.map(({ name }) => name));
  const [last, setLast] = useState({ names, came: "" });
  if (last.names !== names) setLast({ names, came: names === "" ? last.names : "" });

  const isLoading = old.some(({ query }) => query.isFetching);
  const oldest = Math.min(...old.map(({ query }) => query.dataUpdatedAt));
  return (
    <>
      {old.length > 0 && !isLoading && (
        <ErrorState
          // A new element, or a screen reader would not tell a second failure.
          key={old.reduce((sum, { query }) => sum + query.errorUpdateCount, 0)}
          title={`The newest ${names} did not load`}
          message={`${where} shows what it had at ${timeOfCheck(oldest)}. ${old[0]!.error.message}`}
          onRetry={() => old.forEach(({ query }) => void query.refetch())}
        />
      )}
      <p role="status" className={isLoading ? undefined : "sr-only"}>
        {isLoading ? `Loading the newest ${names}.` : last.came && `This page now has the newest ${last.came}.`}
      </p>
    </>
  );
}
