import type { Evidence } from "../../services/shared-types";
import { Badge, type BadgeTone } from "./Badge";
import { CoverageLine } from "./CoverageLine";

const LEVELS: Record<Evidence["level"], { tone: BadgeTone; label: string }> = {
  high: { tone: "mint", label: "High data coverage" },
  partial: { tone: "amber", label: "Partial data coverage" },
  low: { tone: "amber", label: "Low data coverage" },
  none: { tone: "neutral", label: "No data yet" },
};

/** Rounds down, so that 99.9% never reads as complete. The small extra corrects floating point (0.29 * 100). */
function percent(coverage: number): string {
  return coverage < 0.01 ? "under 1%" : `${Math.floor(coverage * 100 + 1e-9)}%`;
}

/** How complete the data behind a result is. */
export function EvidenceBadge({ evidence: { level, coverage } }: { evidence: Evidence }) {
  const { tone, label } = LEVELS[level];
  return (
    <Badge tone={tone}>
      <CoverageLine coverage={coverage ?? 0} />
      <span>
        {coverage === null ? "Data coverage not known" : coverage === 0 ? label : `${label}, ${percent(coverage)}`}
      </span>
    </Badge>
  );
}

type EvidenceDetailsProps = {
  evidence: Evidence;
  /** When the data is from, for data without a collection date. */
  period?: string;
};

/** The badge with the source, the collection date and the note. */
export function EvidenceDetails({ evidence, period = "Date not known" }: EvidenceDetailsProps) {
  return (
    <div className="space-y-3">
      <EvidenceBadge evidence={evidence} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 @max-[14rem]:grid-cols-1">
        <dt className="font-semibold">Source</dt>
        <dd>{evidence.source}</dd>
        <dt className="font-semibold">Collected</dt>
        <dd>{evidence.collected_on ? formatDate(evidence.collected_on) : period}</dd>
      </dl>
      {evidence.note && <p>{evidence.note}</p>}
    </div>
  );
}

function formatDate(isoDate: string): string {
  // A date without a time is read as UTC, so it is also written as UTC.
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(isoDate));
}
