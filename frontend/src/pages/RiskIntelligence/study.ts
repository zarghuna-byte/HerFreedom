import type { components } from "../../services/api-types";

export type MlResults = components["schemas"]["MlResults"];
type Classifier = MlResults["classifier"];
/** A row for each severity in the records, and in it a count for each answer of the method. */
export type Matrix = Classifier["models"]["random_forest"]["confusion_matrix"];

/** Also shown without any results. The type is this one text, so another text in the API stops the type check. */
export const LABEL: MlResults["study_label"] = "UK road-collision study. Not about Peshawar and not about harassment.";
export const LABEL_ID = "study-label";

/** Its first words, for each section. */
export const STUDY_NAME = LABEL.slice(0, LABEL.indexOf("."));

/** The main model first, then the two simple methods. They are only ever shown together. */
export function modelsOf({ models }: Classifier) {
  const { random_forest, logistic_regression, majority_class } = models;
  return [
    { name: `${random_forest.label} (main model)`, model: random_forest },
    { name: logistic_regression.label, model: logistic_regression },
    { name: majority_class.label, model: majority_class },
  ].map(({ name, model: { confusion_matrix: matrix } }) => ({ name, matrix, ...scoresOf(matrix) }));
}

/**
 * The scores come from the counts. The file has them too, but rounded, and rounding them again gives another number
 * than the table of the answers has: 518 of 1,453 is 0.357 and not 0.356.
 */
function scoresOf(matrix: Matrix) {
  const perClass = matrix.map((row, i) => {
    const right = row[i]!;
    const recorded = total(row);
    const answered = total(matrix.map((row) => row[i]!));
    return {
      recorded,
      recall: share(right, recorded),
      precision: share(right, answered),
      f1: share(2 * right, recorded + answered),
    };
  });
  return {
    perClass,
    macroF1: total(perClass.map(({ f1 }) => f1)) / perClass.length,
    balancedAccuracy: total(perClass.map(({ recall }) => recall)) / perClass.length,
  };
}

export const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/** A method that never names a severity gets 0 for it. */
const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

/** The one year whose collisions the methods had not seen. */
export const testYear = ({ year_sets }: Classifier) => period(year_sets.find(({ use }) => use === "test")!.years);

export const score = (value: number) => value.toFixed(3);

/** "2021 to 2025", for years that follow each other. */
export const period = (years: number[]) => (years.length > 1 ? `${years[0]} to ${years.at(-1)}` : String(years[0]));
