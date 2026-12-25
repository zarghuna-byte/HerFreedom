import { type CSSProperties, useId } from "react";

import { count, percent } from "../../components/charts/format";
import { TableScroll } from "../../components/charts/TableScroll";
import { Card } from "../../components/common/Card";
import { Icon } from "../../components/common/Icon";
import { Section } from "./Section";
import { type MlResults, type Model, modelsOf } from "./study";

type Classes = MlResults["classifier"]["classes"];

const HEAD = "border-b border-rose py-2 align-bottom font-semibold";

export function Answers({ classifier }: Pick<MlResults, "classifier">) {
  const { classes } = classifier;
  const models = modelsOf(classifier);
  const [firstRow] = models[0]!.model.confusion_matrix;
  const firstTotal = totalOf(firstRow!);
  return (
    <Section id="answers" kind="Classification">
      <div className="grid gap-5 *:min-w-0 xl:grid-cols-2">
        <div className="space-y-3">
          <p>
            Each table compares the records with the answers of one method. For example, the police recorded{" "}
            {count(firstTotal)} collisions as {classes[0]!.label.toLowerCase()}. The main model gave that answer for{" "}
            {count(firstRow![0]!)} of them ({percent(firstRow![0]! / firstTotal)}).
          </p>
          <p>
            A row adds up to 100%. The darker a box, the larger its share of the row. The boxes with a border and a
            check mark are the right answers.
          </p>
        </div>
        {models.map(({ name, model }) => (
          <Card key={model.key}>
            <AnswerTable name={name} classes={classes} rows={model.confusion_matrix} />
          </Card>
        ))}
      </div>
    </Section>
  );
}

/** The rows are what the police recorded, the columns what the method answered. */
function AnswerTable({ name, classes, rows }: { name: string; classes: Classes; rows: Model["confusion_matrix"] }) {
  const nameId = useId();
  return (
    <>
      <h3 id={nameId} className="pb-2 text-lg">
        {name}
      </h3>
      <TableScroll aria-labelledby={nameId}>
        <table aria-labelledby={nameId} className="w-full text-sm wrap-normal">
          <thead>
            <tr>
              <th scope="col" rowSpan={2} className={`${HEAD} text-left`}>
                In the records
              </th>
              <th scope="colgroup" colSpan={classes.length} className="px-2 pt-2 text-center font-semibold">
                Answer of the method
              </th>
              <th scope="col" rowSpan={2} className={`${HEAD} text-right`}>
                Total
              </th>
            </tr>
            <tr>
              {classes.map(({ code, label }) => (
                <th key={code} scope="col" className={`${HEAD} w-1/3 px-0.5 text-center`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((counts, i) => {
              const total = totalOf(counts);
              return (
                <tr key={classes[i]!.code}>
                  <th scope="row" className="pr-1 text-left font-semibold">
                    {classes[i]!.label}
                  </th>
                  {counts.map((value, j) => (
                    <td key={classes[j]!.code} className="px-0.5 py-1" style={shareStyle(value / total)}>
                      <div
                        className={`relative rounded-badge border-2 bg-[color-mix(in_srgb,var(--color-rose)_var(--share),var(--color-white))] py-2 text-center tabular-nums ${i === j ? "border-plum" : "border-blush"}`}
                      >
                        <span className="block text-base font-semibold">{percent(value / total)}</span>{" "}
                        <span className="block text-xs">{count(value)}</span>
                        {i === j && (
                          <>
                            <span className="sr-only"> right answers</span>
                            {/* On the corner, where it takes no room from the numbers on a phone. */}
                            <Icon name="check" className="absolute -top-2 -right-2 rounded-full bg-white" />
                          </>
                        )}
                      </div>
                    </td>
                  ))}
                  <td className="pl-1.5 text-right text-xs tabular-nums sm:text-sm">{count(total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}

const totalOf = (counts: number[]) => counts.reduce((sum, value) => sum + value, 0);

/** How much of the colour a box gets. The numbers in it say the same. */
const shareStyle = (share: number) => ({ "--share": `${share * 100}%` }) as CSSProperties;
