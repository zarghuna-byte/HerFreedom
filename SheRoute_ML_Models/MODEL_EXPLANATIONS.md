# SheRoute model explanations

## Random Forest

**Learning type:** supervised classification.

A Random Forest is a collection of decision trees. Each tree asks a sequence of questions about the input fields. The forest combines the trees' votes to choose Fatal, Serious or Slight. SheRoute's fitted model has 100 trees and uses class weighting to give rare severities more influence while training.

The training features are contextual collision details such as time, road and junction codes, weather, vehicle count and involvement flags. The saved encoder handles categorical fields and missing values before the forest sees a numeric matrix. The target is the severity police recorded after an injury collision. It is not a prediction of whether a collision will happen.

The forest was selected using macro-F1 on 2024 after training on 2021–2023. It scored macro-F1 0.3962 on the separate 2025 holdout, above Logistic Regression at 0.3443 and the most-frequent baseline at 0.2830. Its balanced accuracy was 0.4841, slightly below Logistic Regression's 0.5006. Fatal-class precision was only 0.0620. The forest is useful for demonstrating classification and its limitations, not for operational decisions.

## K-Means

**Learning type:** unsupervised clustering.

K-Means places each location into the group whose centre is nearest. The saved SheRoute model was fitted to 5,903 Leeds collisions from 2021–2024 using projected British National Grid easting and northing in metres. It contains 13 centres. The experiment selected 13 because it had the highest silhouette score in the tested range k=4…20. Its silhouette score, 0.3951, indicates modest separation, so groups overlap.

A cluster number is just a label assigned by the algorithm. It is not a safety rating. Clusters represent historical road-collision concentrations, not harassment or danger zones. The K-Means script converts genuine explorer latitude/longitude coordinates to EPSG:27700 before calling the saved model.

## Isolation Forest

**Learning type:** unsupervised anomaly detection.

Isolation Forest builds random splits that isolate unusual rows in fewer steps than common rows. It can run without a target label. SheRoute's saved artifact includes a fitted encoder and an Isolation Forest with contamination 0.01. Scikit-learn returns `1` for a normal record and `-1` for an anomaly.

The configured contamination makes the model flag about one percent of the input records. It is not accuracy: this experiment has no verified anomaly labels to compare against. SheRoute flagged 5,138 of 513,748 collision records. An anomaly means that a combination of recorded fields was unusual to the model; it does not automatically mean a dangerous event or predict a future collision.

## Shared limitations

All three models use STATS19, which covers police-recorded injury road collisions. Recording practices, missing values and class imbalance affect results. STATS19 does not measure harassment, gender-based violence or a person's sense of safety. These model outputs can help explain historical road-collision evidence, but cannot prove causation or declare a route safe.
