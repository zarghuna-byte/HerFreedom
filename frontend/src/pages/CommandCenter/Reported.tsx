import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { MonthlyReports } from "../../components/charts/MonthlyReports";
import { Badge } from "../../components/common/Badge";
import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { facilitiesQuery } from "../../components/maps/map-queries";
import { whereIs } from "../../components/maps/map-words";
import { CATEGORIES, monthInWords, type PublicReport, TIME_BANDS, VERIFICATION } from "../../services/reports";
import { PLACEHOLDER } from "./placeholder";
import type { Summary } from "./useSummary";

/** The newest public reports and the months. `summary` is undefined while it loads. */
export function Reported({ summary }: { summary: Summary | undefined }) {
  const about = summary?.indicators.find(({ key }) => key === "reports");
  return (
    <section aria-labelledby="reported-heading">
      <h2 id="reported-heading" className="text-2xl">
        What people reported
      </h2>
      <div className="mt-4 grid items-start gap-5 *:min-w-0 @3xl:grid-cols-2">
        {!summary || !about ? (
          <>
            <div aria-hidden className={`h-96 ${PLACEHOLDER}`} />
            <div aria-hidden className={`h-96 ${PLACEHOLDER}`} />
          </>
        ) : (
          <>
            <div className="space-y-4">
              <Card>
                <h3 className="text-lg">Newest reports</h3>
                {summary.recent_reports.length > 0 ? (
                  <NewestReports reports={summary.recent_reports} />
                ) : (
                  <p className="mt-2">{about.plain}</p>
                )}
              </Card>
              <Link to="/app/reports" className={buttonClass("secondary")}>
                {summary.recent_reports.length > 0 ? "Open Community Reports" : "Report a problem"}
              </Link>
            </div>
            <div className="space-y-4">
              <MonthlyReports trend={summary.trend} about="Public reports in Peshawar." why={about.why} />
              <Link to="/app/insights" className={buttonClass("secondary")}>
                All counts in Reports & Insights
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function NewestReports({ reports }: { reports: PublicReport[] }) {
  const places = useQuery(facilitiesQuery);
  return (
    <ul className="mt-2 divide-y divide-rose border-t border-rose">
      {reports.map(({ id, category, cell, month, time_band, verification }) => (
        <li key={id} className="space-y-1 py-3 last:pb-0">
          <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-semibold">{CATEGORIES[category].label}</span>{" "}
            <Badge tone={verification === "verified" ? "mint" : "neutral"}>{VERIFICATION[verification].label}</Badge>
          </p>{" "}
          <p className="text-sm">
            {monthInWords(month)}, {TIME_BANDS[time_band].label.toLowerCase()}
          </p>{" "}
          <p className="text-sm">
            {/* No numbers for a moment, only to change them into words. */}
            {places.isPending ? "\u00a0" : `In a square ${whereIs(cell, places.data?.facilities ?? [])}`}
          </p>
        </li>
      ))}
    </ul>
  );
}
