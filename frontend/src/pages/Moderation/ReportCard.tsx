import { useId } from "react";

import { Badge, type BadgeTone } from "../../components/common/Badge";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";
import { ReportSquare } from "../../components/maps/ReportSquare";
import type { components } from "../../services/api-types";
import {
  CATEGORIES,
  type Category,
  dayInWords,
  isSensitive,
  keysOf,
  monthInWords,
  TIME_BANDS,
  type TimeBand,
  VERIFICATION,
} from "../../services/reports";

export type ModeratorReport = components["schemas"]["ModeratorReport"];
export type Action = components["schemas"]["Decision"]["action"];

/** The words for each decision, for the buttons and for the explanation above the queue. */
export const ACTIONS: Record<Action, string> = {
  approve_unverified: "Approve as unverified",
  approve_verified: "Approve as verified",
  reject: "Reject",
};

const STATUS: Record<ModeratorReport["status"], { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting", tone: "neutral" },
  approved: { label: "Approved", tone: "mint" },
  rejected: { label: "Rejected", tone: "neutral" },
};

const bandInWords = (band: TimeBand) => TIME_BANDS[band].label.toLowerCase();

type ReportCardProps = {
  report: ModeratorReport;
  /** What the moderator chose. It is the category of the report until she corrects it. */
  category: Category;
  onCorrect: (category: Category) => void;
  onDecide: (action: Action) => void;
  /** The decision about this report that is on its way. */
  deciding: Action | null;
  /** Another decision is on its way. */
  locked: boolean;
  problem: string | null;
  onMap: boolean;
  onToggleMap: () => void;
};

export function ReportCard({
  report,
  category,
  onCorrect,
  onDecide,
  deciding,
  locked,
  problem,
  onMap,
  onToggleMap,
}: ReportCardProps) {
  const id = useId();
  const { status, verification } = report;
  const text = "rounded-control bg-pearl p-3 whitespace-pre-wrap wrap-anywhere";
  return (
    <Card as="article" aria-labelledby={id} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={id} className="text-xl">
          {CATEGORIES[report.category].label}
        </h3>
        <div className="flex flex-wrap gap-2">
          {report.over_limit && <Badge tone="amber">Over the limit</Badge>}
          <Badge tone={STATUS[status].tone}>
            {STATUS[status].label}
            {verification && `, ${VERIFICATION[verification].label.toLowerCase()}`}
          </Badge>
        </div>
      </div>
      {report.over_limit && (
        <p className="text-sm">
          More reports than usual came from one internet connection at that time. This one can still be real: many people
          can share a connection.
        </p>
      )}

      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm font-semibold">Happened</dt>
          <dd>
            {/* Without the day it was sent, the day it happened is erased too. Only its month is left. */}
            {report.submitted_on ? dayInWords(report.happened_on) : monthInWords(report.happened_on)},{" "}
            {bandInWords(report.time_band)}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-semibold">Sent</dt>
          <dd>{report.submitted_on ? dayInWords(report.submitted_on) : "The day is erased"}</dd>
        </div>
      </dl>
      <ReportSquare cell={report.cell} onMap={onMap} onToggle={onToggleMap} />

      {report.description && (
        <div>
          <h4 className="text-sm font-semibold">What happened</h4>
          <p dir="auto" className={text}>
            {report.description}
          </p>
        </div>
      )}
      {report.supporting_text && (
        <div>
          <h4 className="text-sm font-semibold">Supporting details</h4>
          <p dir="auto" className={text}>
            {report.supporting_text}
          </p>
        </div>
      )}
      {!report.description && !report.supporting_text && (
        <p>{report.text_removed ? "The texts are erased, because they were kept long enough." : "It came without a text."}</p>
      )}

      {report.public_from && (
        <p>
          The public can see it not before {dayInWords(report.public_from)}, and only when its square has three or more
          approved reports about harassment or worrying conditions.
        </p>
      )}
      {isSensitive(report.category) ? (
        <SameSquare others={report.same_cell} />
      ) : (
        isSensitive(category) && (
          <p className="rounded-control bg-amber-soft p-3 text-amber">
            You will see the other reports about harassment or worrying conditions in this square after your decision.
          </p>
        )
      )}

      <div className="space-y-4 border-t border-rose pt-4">
        <Field
          as="select"
          label="Kind of report"
          hint="Correct it here before you decide."
          className="max-w-sm"
          disabled={locked || !!deciding}
          value={category}
          onChange={(event) => onCorrect(event.target.value as Category)}
        >
          {keysOf(CATEGORIES).map((value) => (
            <option key={value} value={value}>
              {CATEGORIES[value].label}
            </option>
          ))}
        </Field>
        {problem && (
          <div role="alert" className="flex flex-wrap gap-3 rounded-control bg-amber-soft px-[min(1rem,5vw)] py-4 text-amber">
            <Icon name="alert" className="mt-0.5" />
            <p className="min-w-0 flex-1 basis-48">{problem}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          {keysOf(ACTIONS).map((action) => (
            <Button
              key={action}
              variant={action === "reject" ? "danger" : "secondary"}
              busy={deciding === action}
              disabled={locked || (!!deciding && deciding !== action)}
              aria-describedby={id}
              onClick={() => onDecide(action)}
            >
              {ACTIONS[action]}
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}

/** Two planted reports could open a square for the report of a real person. So a moderator sees all of them together. */
function SameSquare({ others }: { others: ModeratorReport["same_cell"] }) {
  const id = useId();
  if (others.length === 0) {
    return <p>No other report about harassment or worrying conditions came from this square.</p>;
  }
  const approved = others.filter((one) => one.status === "approved").reduce((sum, one) => sum + one.count, 0);
  return (
    <div className="space-y-2 rounded-control bg-blush p-4">
      <h4 id={id} className="font-semibold">
        Other reports from the same square
      </h4>
      <p className="text-sm">
        {approved === 1 ? "1 other is approved." : `${approved} others are approved.`} The public sees them only when
        three or more are approved. Do they look as if they come from one person? Then approving this one could show the
        report of somebody else.
      </p>
      <ul aria-labelledby={id} className="list-disc space-y-1 pl-5 text-sm">
        {others.map((one) => (
          <li key={[one.submitted_on, one.category, one.month, one.time_band, one.status].join()}>
            {one.count} {one.count === 1 ? "report" : "reports"}: {CATEGORIES[one.category].label.toLowerCase()},{" "}
            {monthInWords(one.month)}, {bandInWords(one.time_band)}. {STATUS[one.status].label}.{" "}
            {one.submitted_on ? `Sent on ${dayInWords(one.submitted_on)}.` : "The day is erased."}
          </li>
        ))}
      </ul>
    </div>
  );
}
