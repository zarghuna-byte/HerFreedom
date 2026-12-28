import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { ErrorState } from "../../components/common/ErrorState";
import { LastCheck, timeOfCheck } from "../../components/common/LastCheck";
import { PlanJourney } from "./PlanJourney";
import { RecentRoutes } from "./RecentRoutes";
import { Reported } from "./Reported";
import { SupportSection } from "./SupportSection";
import { type Summary, useSummary } from "./useSummary";
import { WhereNext } from "./WhereNext";
import { YourTrip } from "./YourTrip";

export default function CommandCenter() {
  const client = useQueryClient();
  const { summary, me, accountId, shared, hers, trip, tripUpdatedAt, sessionHasEnded, isSomeoneElse } = useSummary();
  const { dataUpdatedAt, error, errorUpdateCount, isFetching } = summary;
  const failed = error !== null && !isFetching;
  const hasNothing = failed && !shared;

  function tryAgain() {
    // Without a network the map and the account failed too, and one press is enough for all of them.
    void client.refetchQueries({ type: "active", predicate: ({ state }) => state.status === "error" });
  }

  const asOf = shared
    ? `This page shows what it had at ${timeOfCheck(dataUpdatedAt)}. `
    : trip
      ? `Your trip is shown as it was at ${timeOfCheck(tripUpdatedAt)}, so it may be out of date. `
      : "";
  const title = shared
    ? "The newest reports did not load"
    : accountId && !trip
      ? "Your trip and the reports did not load"
      : "The reports did not load";
  return (
    // wrap-anywhere: with very large text on a small phone, a long word breaks instead of being cut off.
    // @container: the parts stand side by side only where there is room for both, also with large text.
    <div className="@container space-y-10 wrap-anywhere">
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl">
            {me.status === "signed-in" ? `Welcome, ${me.account.display_name}` : "Welcome to SheRoute"}
          </h1>
          <LastCheck
            query={{ data: shared, dataUpdatedAt, error, isFetching }}
            countsOf={countsOf}
            loading="Loading the newest reports."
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
        {/* On her way, the trip matters most. The keys keep what she has typed when the order changes. */}
        {(trip ? ["trip", "plan"] : ["plan", "trip"]).map((part) =>
          part === "plan" ? (
            <PlanJourney key="plan" />
          ) : (
            <YourTrip
              key="trip"
              me={me}
              accountId={accountId}
              trip={trip}
              sessionHasEnded={sessionHasEnded}
              isSomeoneElse={isSomeoneElse}
              failed={failed}
            />
          ),
        )}
      </div>
      {hers && (
        <RecentRoutes
          routes={hers.recent_routes}
          options={hers.indicators.find(({ key }) => key === "route_options")}
        />
      )}
      <WhereNext />
      <SupportSection />
      {!hasNothing && <Reported summary={shared} />}
      <About />
    </div>
  );
}

/** What SheRoute is, for someone who opens it for the first time. */
function About() {
  return (
    <section aria-labelledby="about-heading">
      <h2 id="about-heading" className="text-2xl">
        How SheRoute helps
      </h2>
      <ol className="mt-4 grid gap-4 *:min-w-0 @2xl:grid-cols-3">
        {[
          ["Compare", "See the ways to your destination with their time, past road collisions and mapped walkways."],
          ["Decide", "Say what matters to you. SheRoute shows how that puts the routes in order, with every number."],
          ["Tell someone", "Start a check-in, share your trip with a link, and end it when you arrive."],
        ].map(([title, text]) => (
          <li key={title} className="rounded-card bg-blush p-4">
            <h3 className="text-lg">{title}</h3>
            <p className="mt-1">{text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4 max-w-prose">
        SheRoute shows what is known and says what is not. It cannot tell you that a street is safe, and no data is not a
        good sign. The research behind it is in{" "}
        <Link to="/app/insights" className="font-semibold underline decoration-berry decoration-2 underline-offset-4">
          Insights
        </Link>
        .
      </p>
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
