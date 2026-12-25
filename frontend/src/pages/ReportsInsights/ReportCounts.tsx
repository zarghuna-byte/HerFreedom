import { Link } from "react-router";

import type { Insights } from ".";
import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { ColumnChart } from "../../components/charts/ColumnChart";
import { count } from "../../components/charts/format";
import { Badge } from "../../components/common/Badge";
import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { IndicatorCard } from "../../components/common/IndicatorCard";
import { WhyDialog } from "../../components/common/WhyDialog";
import { CATEGORIES, keysOf, monthInWords, TIME_BANDS } from "../../services/reports";

/** In place of a zero, which would look like good news. */
const NO_REPORT = "No public report";

const BY_MONTH = "Reports by month";

type Count = { label: string; value: number | null };

export function ReportCounts({ reports, by_category, by_time_band, by_month, sources }: Insights) {
  const dates = sources.find(({ key }) => key === "reports")?.dates;
  const about = `Public reports in Peshawar. ${dates ?? ""}`.trim();
  const table = (name: string, items: Count[]) => ({
    columns: [name, "Public reports"],
    rows: items.map(({ label, value }) => [label, value === null ? NO_REPORT : count(value)]),
  });

  const categories = keysOf(CATEGORIES)
    .map((key) => ({ label: CATEGORIES[key].label, value: by_category[key] ?? null }))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const bands = keysOf(TIME_BANDS).map((key) => ({
    label: `${TIME_BANDS[key].label} (${TIME_BANDS[key].hours})`,
    value: by_time_band[key] ?? null,
  }));
  const months = by_month.months.map(({ month, count }) => {
    const words = monthInWords(month);
    return {
      label: month === by_month.this_month ? `${words}, so far` : words,
      short: `${words.slice(0, 3)}\u00a0’${words.slice(-2)}`, // the no-break space keeps it in one line
      value: count || null,
    };
  });

  const monthly = by_month.available ? (
    <Card>
      <ChartFigure title={BY_MONTH} about={about} text={by_month.reason} table={table("Month", months)}>
        <ColumnChart items={months} format={count} noValue={NO_REPORT} />
      </ChartFigure>
      <WhyDialog
        title={BY_MONTH}
        what={by_month.reason}
        why={reports.why}
        reliability={<EvidenceDetails evidence={by_month.evidence} />}
      />
    </Card>
  ) : (
    <Card className="flex flex-col items-start gap-3 border-dashed border-berry! shadow-none!">
      <h3 className="text-lg">{BY_MONTH}</h3>
      <Badge tone="neutral">Not available</Badge>
      <p>{by_month.reason}</p>
    </Card>
  );

  return (
    <section aria-labelledby="counts-heading" className="space-y-5">
      <h2 id="counts-heading" className="text-2xl">
        What people reported
      </h2>
      <div className="grid items-start gap-5 *:min-w-0 @3xl:grid-cols-2">
        <div className="space-y-4">
          <IndicatorCard indicator={reports} />
          <p className="max-w-prose">{reports.evidence.note}</p>
        </div>
        {reports.available ? (
          <>
            <Card>
              <ChartFigure title="Reports by category" about={about} table={table("Category", categories)}>
                <BarList items={categories} format={count} noValue={NO_REPORT} />
              </ChartFigure>
            </Card>
            <Card>
              <ChartFigure title="Reports by time of day" about={about} table={table("Time of day", bands)}>
                <BarList items={bands} format={count} noValue={NO_REPORT} />
              </ChartFigure>
            </Card>
            {monthly}
          </>
        ) : (
          <div className="space-y-5">
            <WhatWillStandHere />
            {monthly}
          </div>
        )}
      </div>
    </section>
  );
}

function WhatWillStandHere() {
  return (
    <Card>
      <h3 className="text-lg">What will stand here</h3>
      <p className="mt-2">As soon as there are public reports, this page shows:</p>
      <ul className="mt-2 mb-5 list-disc space-y-2 pl-5 marker:text-berry-strong">
        <li>what people report, such as poor lighting, a blocked walkway or harassment</li>
        <li>at what time of day it happens</li>
        <li>a file with all public reports, which you can download</li>
      </ul>
      <Link to="/app/reports" className={buttonClass("primary")}>
        Send a report
      </Link>
    </Card>
  );
}
