import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { count } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { Tooltip } from "../../components/common/Tooltip";
import { Section } from "./Section";
import type { MlResults } from "./study";

const SHOWN = 8;
const fall = (value: number) => value.toFixed(4);

export function Relied({ classifier: { importance }, dataset }: Pick<MlResults, "classifier" | "dataset">) {
  const { features, repeats, year, sample_size } = importance; // the largest fall comes first
  const rest = features.slice(SHOWN);
  return (
    <Section id="relied" kind="Classification">
      <Card>
        <ChartFigure
          title="Fall of the score"
          help={
            <Tooltip term="Fall of the score">
              How much macro-F1 falls when the values of one detail are mixed up between collisions. A larger fall means
              that the model used this detail more.
            </Tooltip>
          }
          about={`Main model, ${count(sample_size)} collisions in ${dataset.area} in ${year}`}
          text={importance.plain}
          table={{
            columns: ["Detail", "Average fall", `Spread over ${repeats} tries`],
            rows: features.map(({ label, mean, spread }) => [label, fall(mean), fall(spread)]),
          }}
        >
          <BarList items={features.slice(0, SHOWN).map(({ label, mean }) => ({ label, value: mean }))} format={fall} />
          {rest.length > 0 && (
            <p className="mt-4 text-sm">
              Each of the other {rest.length} details makes the score fall by {fall(rest[0]!.mean)} or less. A number
              below 0 in the table means that the score did not fall at all.
            </p>
          )}
        </ChartFigure>
      </Card>
    </Section>
  );
}
