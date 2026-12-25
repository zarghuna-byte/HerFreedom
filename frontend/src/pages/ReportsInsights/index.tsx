import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { serverNow, toServerTime } from "../../services/clock";
import { whenOf } from "../../services/karachi-time";
import { Download } from "./Download";
import { ReportCounts } from "./ReportCounts";
import { Sources } from "./Sources";

export type Insights = components["schemas"]["Insights"];

export default function ReportsInsights() {
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, dataUpdatedAt, error, errorUpdateCount, isFetching, refetch } = useQuery<Insights, ApiError>({
    queryKey: ["insights"],
    queryFn: ({ signal }) => api.get("/api/insights", { signal }),
  });
  const time = whenOf(toServerTime(dataUpdatedAt), serverNow());

  function tryAgain() {
    heading.current!.focus(); // the button goes away
    void refetch();
  }

  return (
    // wrap-anywhere: with very large text on a small phone, a long word breaks instead of being cut off.
    // @container: the parts stand side by side only where there is room for both, also with large text.
    <div className="@container space-y-10 wrap-anywhere">
      <div>
        <h1 ref={heading} tabIndex={-1} className="text-3xl outline-none">
          Reports & Insights
        </h1>
        <p className="mt-2 max-w-prose">
          Counts of the public reports in Peshawar, and where the data in SheRoute comes from.
        </p>
        <p role="status" className="mt-2 text-sm empty:mt-0">
          {data && !error && `Checked for new reports at ${time}.`}
          {data && error && isFetching && `Loading the newest numbers. This page shows what it had at ${time}.`}
        </p>
      </div>
      {error && !isFetching && (
        <ErrorState
          key={errorUpdateCount} // a new element, or a screen reader would not tell a second failure
          title={data && "The newest numbers did not load"}
          message={data ? `This page shows what it had at ${time}. ${error.message}` : error.message}
          onRetry={tryAgain}
        />
      )}
      {data ? (
        <>
          <ReportCounts {...data} />
          {data.reports.available && <Download source={data.sources.find(({ key }) => key === "reports")} />}
          <Sources {...data} />
        </>
      ) : (
        !error && <Skeleton label="Loading the reports and the data sources" lines={8} />
      )}
    </div>
  );
}
