import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { count, percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { Tooltip } from "../../components/common/Tooltip";
import { Limits, LongText, Method, Section } from "./Section";
import { type MlResults, period } from "./study";

const SHOWN = 6;

export function Unusual({ anomalies, dataset }: Pick<MlResults, "anomalies" | "dataset">) {
  // The ones that stand out most come first. The shares come from the counts, because the shares in the file are
  // rounded, and rounding twice gives other numbers than the texts have.
  const conditions = anomalies.conditions.map((condition) => ({
    ...condition,
    name: `${condition.detail}: ${condition.value}`,
    ofUnusual: condition.flagged / anomalies.flagged,
    ofAll: condition.all_records / anomalies.records,
  }));
  return (
    <Section id="unusual" kind="Pattern">
      <Card className="space-y-5">
        <p className="rounded-control bg-amber-soft px-[min(1rem,4vw)] py-3 font-semibold text-amber">{anomalies.meaning}</p>
        <ChartFigure
          title="Conditions that stand out"
          about={`${count(anomalies.flagged)} unusual records of ${count(anomalies.records)}, ${dataset.area}, ${period(anomalies.years)}`}
          text={
            <>
              The first {Math.min(SHOWN, conditions.length)} of {conditions.length} conditions. They are in the order of
              how many times as common they are among the unusual records.{" "}
              <Tooltip term="Times as common">
                The share among the unusual records, divided by the share among all records. 2 means that the condition is
                twice as common there.
              </Tooltip>
            </>
          }
          table={{
            columns: [
              "Condition",
              "Unusual records",
              "Share of the unusual",
              "All records",
              "Share of all",
              "Times as common",
            ],
            rows: conditions.map((condition) => [
              condition.name,
              count(condition.flagged),
              percent(condition.ofUnusual),
              count(condition.all_records),
              percent(condition.ofAll),
              condition.times.toFixed(1),
            ]),
          }}
        >
          <BarList
            items={conditions.slice(0, SHOWN).map(({ name, times, ofUnusual, ofAll }) => ({
              label: name,
              note: `${times.toFixed(1)} times as common`,
              value: ofUnusual,
              compareWith: ofAll,
            }))}
            names={{ value: "Unusual records", compareWith: "All records" }}
            format={percent}
          />
        </ChartFigure>
      </Card>
      <LongText>{anomalies.plain_summary}</LongText>
      <Limits title="Limits of this list" items={anomalies.limitations} />
      <div className="space-y-2">
        <Method title="Do the unusual records change with another start?">{anomalies.repeat_check.plain}</Method>
        <Method title="What happens with details that are blank or unclear?">{anomalies.missing.plain}</Method>
      </div>
    </Section>
  );
}
