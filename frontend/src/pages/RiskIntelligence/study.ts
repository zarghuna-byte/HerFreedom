import type { components } from "../../services/api-types";

export type MlResults = components["schemas"]["MlResults"];
type Classifier = MlResults["classifier"];
export type Model = Classifier["models"][keyof Classifier["models"]];

/** The main model first, then the two simple methods. They are only ever shown together. */
export function modelsOf({ models }: Classifier): { name: string; model: Model }[] {
  const { random_forest, logistic_regression, majority_class } = models;
  return [
    { name: `${random_forest.label} (main model)`, model: random_forest },
    { name: logistic_regression.label, model: logistic_regression },
    { name: majority_class.label, model: majority_class },
  ];
}

export const score = (value: number) => value.toFixed(3);

/** "2021 to 2025", for years that follow each other. */
export const period = (years: number[]) => (years.length > 1 ? `${years[0]} to ${years.at(-1)}` : String(years[0]));
