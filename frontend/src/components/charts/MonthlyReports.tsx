import type { components } from "../../services/api-types";
import { monthInWords, NO_REPORT } from "../../services/reports";
import { Badge } from "../common/Badge";
import { Card } from "../common/Card";
import { EvidenceDetails } from "../common/EvidenceBadge";
import { WhyDialog } from "../common/WhyDialog";
import { ChartFigure } from "./ChartFigure";
import { ColumnChart } from "./ColumnChart";
import { count } from "./format";

const TITLE = "Reports by month";

type MonthlyReportsProps = {
  trend: components["schemas"]["ReportsByMonth"];
  /** The line under the title. */
  about: string;
  /** Why she sees the reports at all, in the words of the API. */
  why: string;
};

/** The public reports of each month, or the reason of the API why there are too few for it. */
export function MonthlyReports({ trend, about, why }: MonthlyReportsProps) {
  const { available, reason, this_month, evidence } = trend;
  if (!available) {
    return (
      <Card className="flex flex-col items-start gap-3 border-dashed border-berry! shadow-none!">
        <h3 className="text-lg">{TITLE}</h3>
        <Badge tone="neutral">Not available</Badge>
        <p>{reason}</p>
      </Card>
    );
  }
  const months = trend.months.map(({ month, count }) => {
    const words = monthInWords(month);
    return {
      label: month === this_month ? `${words}, so far` : words,
      short: `${words.slice(0, 3)}\u00a0’${words.slice(-2)}`, // the no-break space keeps it in one line
      value: count || null,
    };
  });
  const table = {
    columns: ["Month", "Public reports"],
    rows: months.map(({ label, value }) => [label, value === null ? NO_REPORT : count(value)]),
  };
  return (
    <Card>
      <ChartFigure title={TITLE} about={about} text={reason} table={table}>
        <ColumnChart items={months} format={count} noValue={NO_REPORT} />
      </ChartFigure>
      <WhyDialog title={TITLE} what={reason} why={why} reliability={<EvidenceDetails evidence={evidence} />} />
    </Card>
  );
}
