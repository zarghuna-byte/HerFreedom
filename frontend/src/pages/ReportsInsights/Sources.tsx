import { Link } from "react-router";

import type { Insights } from ".";
import { Badge } from "../../components/common/Badge";
import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { EvidenceBadge } from "../../components/common/EvidenceBadge";

type Source = Insights["sources"][number];

/** The UK study has its own part, so that nobody compares its numbers with those of Peshawar. */
export function Sources({ sources, reports }: Insights) {
  const study = sources.find(({ key }) => key === "uk_study");
  return (
    <>
      <section aria-labelledby="sources-heading" className="space-y-5">
        <h2 id="sources-heading" className="text-2xl">
          Where the numbers about Peshawar come from
        </h2>
        <div className="grid items-start gap-5 *:min-w-0 @3xl:grid-cols-2">
          {sources
            .filter((source) => source !== study)
            .map((source) => (
              <SourceCard key={source.key} source={source} noteAbove={reports.evidence.note} />
            ))}
        </div>
      </section>
      {study && (
        <section aria-labelledby="study-heading" className="space-y-5">
          <h2 id="study-heading" aria-describedby="study-label" className="text-2xl">
            A study that is not about Peshawar
          </h2>
          <p id="study-label" className="rounded-control bg-amber-soft px-4 py-3 font-semibold text-amber">
            {study.label}
          </p>
          <SourceCard source={study} />
          <Link to="/app/risk" className={buttonClass("secondary")}>
            See the study in Risk Intelligence
          </Link>
        </section>
      )}
    </>
  );
}

type SourceCardProps = {
  source: Source;
  /** What the page already says about the reports. It is long, so it does not stand here again. */
  noteAbove?: string | null;
};

function SourceCard({ source, noteAbove }: SourceCardProps) {
  const { name, available, holds, dates, credit, coverage } = source;
  return (
    <Card className={`space-y-3 ${available ? "" : "border-dashed border-berry! shadow-none!"}`}>
      <h3 className="text-lg">{name}</h3>
      {!available && <Badge tone="neutral">Not available</Badge>}
      <p>{holds}</p>
      {dates && <p>{dates}</p>}
      {credit && <p>{credit}</p>}
      <Licence {...source} />
      {coverage.length > 0 && (
        <dl className="space-y-4 border-t border-blush pt-4">
          {coverage.map(({ what, evidence }) => (
            <div key={what}>
              <dt className="font-semibold">{what}</dt>
              <dd className="mt-1 space-y-1">
                <EvidenceBadge evidence={evidence} />
                <p className="text-sm">
                  {evidence.note === noteAbove
                    ? "The first part of this page says how to read these reports."
                    : evidence.note}
                </p>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

/** With neither of the two, SheRoute does not know the licence right now, and the page says nothing about it. */
export function Licence({ licence, licence_note }: Pick<Source, "licence" | "licence_note">) {
  if (licence) return <p>Licence: {licence}</p>;
  return licence_note && <p>{licence_note}</p>;
}
