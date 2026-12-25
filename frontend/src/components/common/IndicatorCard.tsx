import type { Indicator } from "../../services/shared-types";
import { Badge } from "./Badge";
import { Card } from "./Card";
import { EvidenceBadge, EvidenceDetails } from "./EvidenceBadge";
import { WhyDialog } from "./WhyDialog";

// One decimal, or two digits for small values, so that 0.04 never reads as 0.
const numbers = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
  maximumSignificantDigits: 2,
  roundingPriority: "morePrecision",
});

type IndicatorCardProps = {
  indicator: Indicator;
  /** For a result that would mislead without the note about its data. The other cards have it behind the button. */
  showNote?: boolean;
};

/** One result with its evidence. When it is not available, it shows the reason and never a number. */
export function IndicatorCard({ indicator, showNote = false }: IndicatorCardProps) {
  const { label, available, value, unit, plain, why, evidence } = indicator;
  return (
    <Card className={`flex flex-col items-start gap-3 ${available ? "" : "border-dashed border-berry! shadow-none!"}`}>
      <h3 className="text-lg">{label}</h3>
      {!available && <Badge tone="neutral">Not available</Badge>}
      {available && value !== null && (
        // Not wider than a small phone with large text, or "0.023" would break into "0.02" and "3".
        <p className="font-heading text-[min(2.25rem,16vw)] leading-[calc(2.5/2.25)] font-semibold tabular-nums">
          {numbers.format(value)}
          {unit && <span className="text-xl">{unit === "%" ? unit : ` ${unit}`}</span>}
        </p>
      )}
      <p>{plain}</p>
      {!available && why !== plain && <p>{why}</p>}
      {showNote && <p>{evidence.note}</p>}
      {available && <EvidenceBadge evidence={evidence} />}
      <div className="mt-auto">
        <WhyDialog title={label} what={plain} why={why} reliability={<EvidenceDetails evidence={evidence} />} />
      </div>
    </Card>
  );
}
