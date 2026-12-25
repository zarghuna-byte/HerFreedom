import { type CSSProperties, useId } from "react";

import { count, percent } from "../../components/charts/format";
import { TableScroll } from "../../components/charts/TableScroll";
import { Card } from "../../components/common/Card";
import { Icon } from "../../components/common/Icon";
import { Section } from "./Section";
import { type Matrix, type MlResults, modelsOf, testYear, total } from "./study";

type Classes = MlResults["classifier"]["classes"];

const HEAD = "border-b border-rose py-2 align-bottom font-semibold";

export function Answers({ classifier, dataset }: Pick<MlResults, "classifier" | "dataset">) {
  const { classes } = classifier;
  const models = modelsOf(classifier);
  const [firstRow] = models[0]!.matrix;
  const firstTotal = total(firstRow!);
  const about = `Collisions that the police recorded, ${dataset.area}, ${testYear(classifier)}`;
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
        {models.map(({ name, matrix }) => (
          <Card key={name}>
            <AnswerTable name={name} about={about} classes={classes} rows={matrix} />
          </Card>
        ))}
      </div>
    </Section>
  );
}

type AnswerTableProps = { name: string; about: string; classes: Classes; rows: Matrix };

/** The rows are what the police recorded, the columns what the method answered. */
function AnswerTable({ name, about, classes, rows }: AnswerTableProps) {
  const id = useId();
  const nameIds = `${id}-name ${id}-about`;
  return (
    <>
      <h3 id={`${id}-name`} className="text-lg">
        {name}
      </h3>
      <p id={`${id}-about`} className="pb-2 text-sm">
        {about}
      </p>
      <TableScroll aria-labelledby={nameIds}>
        <table aria-labelledby={nameIds} className="w-full text-sm wrap-normal">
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
              const recorded = total(counts);
              return (
                <tr key={classes[i]!.code}>
                  <th scope="row" className="pr-1 text-left font-semibold">
                    {classes[i]!.label}
                  </th>
                  {counts.map((value, j) => (
                    <td key={classes[j]!.code} className="px-0.5 py-1" style={shareStyle(value / recorded)}>
                      <div
                        className={`relative rounded-badge border-2 bg-[color-mix(in_srgb,var(--color-rose)_var(--share),var(--color-white))] py-2 text-center tabular-nums ${i === j ? "border-plum" : "border-blush"}`}
                      >
                        <span className="block text-base font-semibold">{percent(value / recorded)}</span>{" "}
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
                  <td className="pl-1.5 text-right text-xs tabular-nums sm:text-sm">{count(recorded)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}

/** How much of the colour a box gets. The numbers in it say the same. */
const shareStyle = (share: number) => ({ "--share": `${share * 100}%` }) as CSSProperties;
