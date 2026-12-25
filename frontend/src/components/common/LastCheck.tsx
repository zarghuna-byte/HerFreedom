import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";

import type { ApiError } from "../../services/api";
import { serverNow, toServerTime } from "../../services/clock";
import { whenOf } from "../../services/karachi-time";

type Query<Data> = Pick<UseQueryResult<Data, ApiError>, "data" | "error" | "dataUpdatedAt" | "isFetching">;

type LastCheckProps<Data> = {
  query: Query<Data>;
  /** Only what comes from the reports. The numbers have changed when this text is another one. */
  countsOf: (data: Data) => string;
  /** Stands here until there is an answer. Leave it out when another part of the page says that it loads. */
  loading?: string;
};

/** When the numbers of a page were asked for: "18:05". For `ErrorState` too, when a page keeps its old numbers. */
export const timeOfCheck = (dataUpdatedAt: number) => whenOf(toServerTime(dataUpdatedAt), serverNow());

/** Says when the page last asked for new reports, and tells a screen reader only what is news. */
export function LastCheck<Data>({ query, countsOf, loading }: LastCheckProps<Data>) {
  const { data, error, dataUpdatedAt, isFetching } = query;
  const news = useNews(query, countsOf);
  const time = timeOfCheck(dataUpdatedAt);
  const checked = `Checked for new reports at ${time}.`;
  const toTell = news !== "" && !isFetching; // gone during the next request, so that the same words can be told again
  return (
    <>
      {data && !error && !toTell && <p className="mt-2 text-sm">{checked}</p>}
      <p role="status" className="mt-2 text-sm empty:mt-0">
        {!data && !error && loading}
        {data && !error && toTell && (news === "changed" ? `${checked} The numbers have changed.` : checked)}
        {data && error && isFetching && `Loading the newest numbers. This page shows what it had at ${time}.`}
      </p>
    </>
  );
}

/**
 * What there is to tell about the last answer. TanStack Query asks again each time she comes back to this page or to
 * the tab, and then only other numbers are news. The first answer, and one after a failure, are always news.
 */
function useNews<Data>({ data, error, dataUpdatedAt }: Query<Data>, countsOf: (data: Data) => string) {
  const [last, setLast] = useState({ data, error, dataUpdatedAt, news: "" });
  if (last.dataUpdatedAt !== dataUpdatedAt || last.error !== error) {
    const changed = last.data && data && countsOf(last.data) !== countsOf(data);
    const waited = !last.data || last.error;
    setLast({ data, error, dataUpdatedAt, news: changed ? "changed" : waited ? "loaded" : "" });
  }
  return last.news;
}
