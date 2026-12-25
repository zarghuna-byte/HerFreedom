import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { ErrorState } from "../../components/common/ErrorState";
import { IndicatorCard } from "../../components/common/IndicatorCard";
import { LastCheck, timeOfCheck } from "../../components/common/LastCheck";
import { CityMapSection } from "./CityMapSection";
import { PLACEHOLDER } from "./placeholder";
import { RecentRoutes } from "./RecentRoutes";
import { Reported } from "./Reported";
import { type Summary, useSummary } from "./useSummary";
import { WhereNext } from "./WhereNext";
import { YourTrip } from "./YourTrip";

export default function CommandCenter() {
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const tripBox = useRef<HTMLElement>(null);
  const { summary, me, accountId, shared, hers, trip, tripUpdatedAt, sessionHasEnded, isSomeoneElse } = useSummary();
  const { dataUpdatedAt, error, errorUpdateCount, isFetching } = summary;
  const failed = error !== null && !isFetching;
  const hasNothing = failed && !shared;

  function tryAgain() {
    heading.current!.focus(); // the button goes away
    // Without a network the map and the account failed too, and one press is enough for all of them.
    void client.refetchQueries({ type: "active", predicate: ({ state }) => state.status === "error" });
  }

  const asOf = shared
    ? `This page shows what it had at ${timeOfCheck(dataUpdatedAt)}. `
    : trip
      ? `Your trip is shown as it was at ${timeOfCheck(tripUpdatedAt)}, so it may be out of date. `
      : "";
  const title = shared
    ? "The newest numbers did not load"
    : accountId && !trip
      ? "Your trip and the numbers did not load"
      : "The numbers did not load";
  return (
    // wrap-anywhere: with very large text on a small phone, a long word breaks instead of being cut off.
    // @container: the parts stand side by side only where there is room for both, also with large text.
    <div className="@container space-y-10 wrap-anywhere">
      <div className="space-y-6">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-3xl outline-none">
            Command Center
          </h1>
          <p className="mt-2 max-w-prose">What public data says about Peshawar, and where to go next.</p>
          <LastCheck
            query={{ data: shared, dataUpdatedAt, error, isFetching }}
            countsOf={countsOf}
            loading="Loading the numbers."
          />
        </div>
        {failed && (
          <ErrorState
            key={errorUpdateCount} // a new element, or a screen reader would not tell a second failure
            title={title}
            message={asOf + error.message}
            onRetry={tryAgain}
          />
        )}
        <YourTrip
          ref={tripBox}
          me={me}
          accountId={accountId}
          trip={trip}
          sessionHasEnded={sessionHasEnded}
          isSomeoneElse={isSomeoneElse}
          failed={failed}
        />
      </div>
      <WhereNext />
      {!hasNothing && <Numbers summary={shared} />}
      <CityMapSection />
      {!hasNothing && <Reported summary={shared} />}
      {hers && (
        <RecentRoutes
          routes={hers.recent_routes}
          options={hers.indicators.find(({ key }) => key === "route_options")}
        />
      )}
    </div>
  );
}

/** `summary` is undefined while it loads. */
function Numbers({ summary }: { summary: Summary | undefined }) {
  const reports = summary?.indicators.find(({ key }) => key === "reports");
  return (
    <section aria-labelledby="numbers-heading">
      <h2 id="numbers-heading" className="text-2xl">
        Peshawar in public data
      </h2>
      <div className="mt-4 grid gap-5 *:min-w-0 @xl:grid-cols-2 @4xl:grid-cols-3">
        {summary
          ? summary.indicators.map((indicator) => (
              // Never the hotspots alone: only the note says that the search can miss a group.
              <IndicatorCard key={indicator.key} indicator={indicator} showNote={indicator.key === "hotspots"} />
            ))
          : Array.from({ length: 6 }, (_, card) => <div key={card} aria-hidden className={`h-64 ${PLACEHOLDER}`} />)}
      </div>
      {reports && <p className="mt-4 max-w-prose">{reports.evidence.note}</p>}
    </section>
  );
}

/** Only what comes from the reports. Her own routes are no news about the city, and the map data does not change. */
const countsOf = ({ indicators, recent_reports, trend }: Summary) =>
  JSON.stringify([
    indicators.filter(({ key }) => key === "reports" || key === "hotspots").map(({ value }) => value),
    recent_reports,
    trend.months.filter(({ count }) => count > 0),
  ]);
