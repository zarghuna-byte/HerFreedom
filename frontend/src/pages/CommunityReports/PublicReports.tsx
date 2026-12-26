import { useQuery } from "@tanstack/react-query";
import { type Ref, useState } from "react";
import { flushSync } from "react-dom";

import { Badge } from "../../components/common/Badge";
import { Button } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { LoadingTheNewest, NewestHaveLoaded, NotTheNewest } from "../../components/common/NotTheNewest";
import { Skeleton } from "../../components/common/Skeleton";
import { ReportSquare } from "../../components/maps/ReportSquare";
import { api, type ApiError } from "../../services/api";
import { CATEGORIES, keysOf, monthInWords, type PublicReport, TIME_BANDS, VERIFICATION } from "../../services/reports";

const PART = 20;

const headingId = (id: string) => `report-${id}`;

/** The approved reports. The server decides which ones may be shown, and gives the month but never the day. */
export function PublicReports({ headingRef }: { headingRef: Ref<HTMLHeadingElement> }) {
  const [shown, setShown] = useState(PART);
  const [onMap, setOnMap] = useState<string | null>(null);
  const query = useQuery<PublicReport[], ApiError>({
    queryKey: ["public-reports"],
    queryFn: ({ signal }) => api.get("/api/reports", { signal }),
    meta: { public: true },
  });
  const { data, error, refetch } = query;
  const parts = [{ name: "reports", query }];

  function showMore() {
    flushSync(() => setShown(shown + PART));
    document.getElementById(headingId(data![shown]!.id))!.focus(); // the button may be gone
  }

  return (
    <section aria-labelledby="approved-heading" className="space-y-4">
      <h2 id="approved-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-6 text-2xl">
        Approved reports
      </h2>
      <p>
        People choose what they report, and many things are never reported. So a short list, or an empty one, does not
        mean lower risk. Reports about harassment or worrying conditions appear in the next month at the earliest, and
        only when there are several in the same area.
      </p>
      <dl className="space-y-2">
        {keysOf(VERIFICATION).map((verification) => (
          <div key={verification} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <dt>
              <VerificationBadge verification={verification} />
            </dt>
            <dd className="text-sm">{VERIFICATION[verification].meaning}</dd>
          </div>
        ))}
      </dl>

      <div role="status" className="empty:m-0">
        <LoadingTheNewest parts={parts} />
      </div>
      <NewestHaveLoaded parts={parts} />
      <NotTheNewest parts={parts} where="This list" />
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <Skeleton label="Loading the approved reports" lines={5} />
      ) : data.length === 0 ? (
        <EmptyState title="No approved reports yet">Approved reports appear here.</EmptyState>
      ) : (
        <>
          <p className="font-semibold">
            {data.length} approved {data.length === 1 ? "report" : "reports"}, newest month first
          </p>
          <ul className="space-y-3">
            {data.slice(0, shown).map((report) => (
              <li key={report.id}>
                <PublicReportCard
                  report={report}
                  onMap={report.id === onMap}
                  onToggle={() => setOnMap(report.id === onMap ? null : report.id)}
                />
              </li>
            ))}
          </ul>
          {data.length > shown && (
            <Button variant="secondary" onClick={showMore}>
              Show more reports
            </Button>
          )}
        </>
      )}
    </section>
  );
}

type PublicReportCardProps = { report: PublicReport; onMap: boolean; onToggle: () => void };

function PublicReportCard({ report, onMap, onToggle }: PublicReportCardProps) {
  const { id, category, cell, month, time_band, verification } = report;
  return (
    <article aria-labelledby={headingId(id)} className="rounded-card border border-rose bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={headingId(id)} tabIndex={-1} className="scroll-mt-6 text-lg">
          {CATEGORIES[category].label}
        </h3>
        <VerificationBadge verification={verification} />
      </div>
      <p>
        {monthInWords(month)}, {TIME_BANDS[time_band].label.toLowerCase()}
      </p>
      <ReportSquare cell={cell} onMap={onMap} onToggle={onToggle} />
    </article>
  );
}

function VerificationBadge({ verification }: Pick<PublicReport, "verification">) {
  return <Badge tone={verification === "verified" ? "mint" : "amber"}>{VERIFICATION[verification].label}</Badge>;
}
