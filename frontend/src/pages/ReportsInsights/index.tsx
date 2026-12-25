import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { ErrorState } from "../../components/common/ErrorState";
import { LastCheck, timeOfCheck } from "../../components/common/LastCheck";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { Download } from "./Download";
import { ReportCounts } from "./ReportCounts";
import { Sources } from "./Sources";

export type Insights = components["schemas"]["Insights"];

export default function ReportsInsights() {
  const heading = useRef<HTMLHeadingElement>(null);
  const insights = useQuery<Insights, ApiError>({
    queryKey: ["insights"],
    queryFn: ({ signal }) => api.get("/api/insights", { signal }),
  });
  const { data, dataUpdatedAt, error, errorUpdateCount, isFetching, refetch } = insights;
  const time = timeOfCheck(dataUpdatedAt);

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
        <LastCheck query={insights} countsOf={countsOf} />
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

/** Only what comes from the reports. The present month and the sources can change without a new report. */
const countsOf = ({ reports, by_category, by_time_band, by_month }: Insights) =>
  JSON.stringify([reports.value, by_category, by_time_band, by_month.months.filter(({ count }) => count > 0)]);
