import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { count } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { Tooltip } from "../../components/common/Tooltip";
import { Section } from "./Section";
import { type MlResults, score } from "./study";

const SHOWN = 8;
const fall = (value: number) => value.toFixed(4);

/** For a fall that is not much larger than its changes from try to try. */
const note = (mean: number, spread: number) =>
  spread > Math.abs(mean) / 2 ? { note: `spread ${fall(spread)}` } : {};

export function Relied({ classifier: { importance }, dataset }: Pick<MlResults, "classifier" | "dataset">) {
  const { features, repeats, year, sample_size, score_before } = importance; // the largest fall comes first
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
          about={`Main model, ${count(sample_size)} collisions in ${dataset.area} in ${year}. Macro-F1 starts at ${score(score_before)}.`}
          text={importance.plain}
          table={{
            columns: ["Detail", "Average fall", `Spread over ${repeats} tries`],
            rows: features.map(({ label, mean, spread }) => [label, fall(mean), fall(spread)]),
          }}
        >
          <BarList
            items={features.slice(0, SHOWN).map(({ label, mean, spread }) => ({
              label,
              value: mean,
              ...note(mean, spread),
            }))}
            format={fall}
          />
          <p className="mt-4 text-sm">
            Spread is how much the fall changed over {repeats} tries. It stands beside a name when it is more than half
            of the fall, because the place of that detail in the list is then not sure.
          </p>
          {rest.length > 0 && (
            <p className="mt-2 text-sm">
              Each of the other {rest.length} details makes the score fall by {fall(rest[0]!.mean)} or less. A number
              below 0 in the table means that the score did not fall at all.
            </p>
          )}
        </ChartFigure>
      </Card>
    </Section>
  );
}
