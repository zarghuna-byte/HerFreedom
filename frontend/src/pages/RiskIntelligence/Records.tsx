import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { ColumnChart } from "../../components/charts/ColumnChart";
import { count, percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { EvidenceBadge } from "../../components/common/EvidenceBadge";
import { Section } from "./Section";
import { type MlResults, period } from "./study";

type Pattern = MlResults["patterns"]["hour"];

export function Records({ patterns, dataset }: Pick<MlResults, "patterns" | "dataset">) {
  const { hour, month, light, weather, severity } = patterns;
  const about = `Collisions that the police recorded, ${dataset.area}, ${period(patterns.years)}`;
  const figure = (pattern: Pattern) => ({
    title: pattern.title,
    about,
    text: pattern.plain,
    table: tableOf(pattern),
  });
  return (
    <Section id="records" kind="Pattern">
      <p className="max-w-prose font-semibold">{patterns.note}</p>
      <div className="@container">
        <EvidenceBadge evidence={dataset.evidence} />
      </div>
      <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-2">
        <Card>
          <ChartFigure {...figure(hour)}>
            <ColumnChart
              items={hour.counts.map((item) => ({ label: item.label, short: item.label.slice(0, 2), value: item.count }))}
              format={count}
            />
          </ChartFigure>
        </Card>
        <Card>
          <ChartFigure {...figure(month)}>
            <ColumnChart
              items={month.counts.map((item) => ({ label: item.label, short: item.label.slice(0, 3), value: item.count }))}
              format={count}
            />
          </ChartFigure>
        </Card>
        {[[light, severity], [weather]].map((patterns, i) => (
          <div key={i} className="space-y-5">
            {patterns.map((pattern) => (
              <Card key={pattern.title}>
                <ChartFigure {...figure(pattern)}>
                  <BarList
                    items={pattern.counts.map((item) => ({ label: item.label, value: item.count }))}
                    format={count}
                  />
                </ChartFigure>
              </Card>
            ))}
          </div>
        ))}
      </div>
    </Section>
  );
}

function tableOf({ title, counts, no_value }: Pattern) {
  const known = counts.reduce((sum, item) => sum + item.count, 0);
  const rows = counts.map((item) => [item.label, count(item.count), percent(item.count / known)]);
  // A record without a value is not one of the shares, and it is not hidden either.
  if (no_value > 0) rows.push(["No value in the record", count(no_value), "not counted"]);
  return { columns: [title, "Collisions", "Share"], rows };
}
