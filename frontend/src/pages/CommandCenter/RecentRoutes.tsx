import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import type { components } from "../../services/api-types";
import { serverNow } from "../../services/clock";
import { whenOf } from "../../services/uk-time";
import type { Indicator } from "../../services/shared-types";
import { PREFERENCES } from "../SafeRoute/trip";

type Route = components["schemas"]["RecentRouteOut"];

/** `routes` is null when her route history is off. `options` says so in the words of the API. */
export function RecentRoutes({ routes, options }: { routes: Route[] | null; options: Indicator | undefined }) {
  return (
    <section aria-labelledby="routes-heading">
      <h2 id="routes-heading" className="text-2xl">
        Your recent routes
      </h2>
      <Card className="mt-4 space-y-4">
        {routes?.length ? (
          <>
            <p>
              What you chose when you compared routes. These are not the routes themselves: SheRoute works them out
              again each time.
            </p>
            <ul className="divide-y divide-rose border-y border-rose">
              {routes.map((route, index) => (
                <li key={index} className="py-3">
                  <RecentRoute {...route} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          options && (
            <div className="space-y-2">
              <p>{options.plain}</p>
              {options.why !== options.plain && <p>{options.why}</p>}
            </div>
          )
        )}
        {routes === null ? (
          <Link to="/app/settings" className={buttonClass("secondary")}>
            Open Settings & Privacy
          </Link>
        ) : (
          <Link to="/app/route" className={buttonClass("secondary")}>
            Open SafeRoute
          </Link>
        )}
      </Card>
    </section>
  );
}

function RecentRoute(route: Route) {
  const { origin, destination, origin_name, destination_name, mode, preference, option_count, compared_at } = route;
  return (
    <>
      <p className="font-semibold">
        From <End name={origin_name} /> to <End name={destination_name} />
      </p>{" "}
      <p className="text-sm">
        {mode === "walk" ? "Walk" : "Drive"}, {PREFERENCES[preference].label}. {option_count} route{" "}
        {option_count === 1 ? "option" : "options"}. Compared at {whenOf(compared_at, serverNow())}.
      </p>{" "}
      <Link
        to="/app/route"
        state={{ origin: { ...origin, name: origin_name }, destination: { ...destination, name: destination_name } }}
        className={`${buttonClass("quiet")} -ml-4`}
      >
        Compare again <span className="sr-only">to {destination_name ?? "a point without a name"}</span>
      </Link>
    </>
  );
}

/** Her position and a point on the map have no name. */
const End = ({ name }: { name: string | null }) => (name ? <span dir="auto">{name}</span> : "a point without a name");
