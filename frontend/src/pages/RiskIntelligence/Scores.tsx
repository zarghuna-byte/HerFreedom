import type { ReactNode } from "react";

import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { DataTable } from "../../components/charts/DataTable";
import { count } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { Tooltip } from "../../components/common/Tooltip";
import { Limits, Section } from "./Section";
import { type MlResults, modelsOf, period, score } from "./study";

const USES = { train: "Years to learn from", tune: "Year to choose the settings", test: "Year for the scores" };

export function Scores({ classifier, dataset }: Pick<MlResults, "classifier" | "dataset">) {
  const models = modelsOf(classifier);
  const scoredOn = period(classifier.year_sets.find(({ use }) => use === "test")!.years);
  return (
    <Section id="scores" kind="Classification">
      <div className="space-y-2">
        <p>
          <strong>The question for each method:</strong> {classifier.question}
        </p>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          {classifier.year_sets.map(({ use, years, collisions }) => (
            <div key={use}>
              <dt className="text-sm">{USES[use]}</dt>
              <dd className="font-semibold">
                {period(years)} ({count(collisions)} collisions)
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <Card>
        <ChartFigure
          title="Two scores for the three methods"
          about={`${dataset.area}, ${scoredOn}. Each line ends at 1, the best score there is.`}
          table={{
            columns: ["Method", "Macro-F1", "Balanced accuracy"],
            rows: models.map(({ name, model }) => [name, score(model.macro_f1), score(model.balanced_accuracy)]),
          }}
        >
          <div className="grid gap-x-10 gap-y-8 *:min-w-0 lg:grid-cols-2">
            <div>
              <Term name="Macro-F1">
                One score for all severities, from 0 to 1. It looks at the F1 of each severity and takes the average, so
                each severity counts the same, also the rare ones.
              </Term>
              <BarList
                label="Macro-F1"
                items={models.map(({ name, model }) => ({ label: name, value: model.macro_f1 }))}
                format={score}
                max={1}
              />
            </div>
            <div>
              <Term name="Balanced accuracy">
                The share of the collisions that a method finds, averaged over the severities, from 0 to 1. It does not
                count how often the method names a severity by mistake.
              </Term>
              <BarList
                label="Balanced accuracy"
                items={models.map(({ name, model }) => ({ label: name, value: model.balanced_accuracy }))}
                format={score}
                max={1}
              />
            </div>
          </div>
        </ChartFigure>
      </Card>

      <Card className="grid gap-x-10 gap-y-8 *:min-w-0 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-lg">Scores for each severity</h3>
          <p>From 0 to 1. A method that never names a severity gets 0 for it.</p>
          <div className="flex flex-wrap gap-x-6">
            <Term name="Recall">
              The share of the collisions with this severity that the method found. The rest of them it missed.
            </Term>
            <Term name="Precision">
              The share of the answers with this severity that were right. The rest were false alarms.
            </Term>
            <Term name="F1">
              Recall and precision in one number, from 0 to 1. It is high only when both of them are high.
            </Term>
          </div>
        </div>
        {classifier.classes.map(({ code, label }, i) => (
          <DataTable
            key={code}
            caption={`${label}: ${count(models[0]!.model.per_class[i]!.support)} collisions`}
            columns={["Method", "Recall", "Precision", "F1"]}
            rows={models.map(({ name, model }) => {
              const { recall, precision, f1 } = model.per_class[i]!;
              return [name, score(recall), score(precision), score(f1)];
            })}
          />
        ))}
      </Card>

      <Limits title="Limits of these models" items={classifier.limitations} />
    </Section>
  );
}

/** The name of a score with its explanation. */
function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 py-1 font-semibold wrap-break-word">
      {name}
      <Tooltip term={name}>{children}</Tooltip>
    </p>
  );
}
