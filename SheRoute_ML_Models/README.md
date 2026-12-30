# SheRoute ML Models

This folder contains the **actual saved SheRoute model explanations and presentation scripts**. The Python scripts load existing artifacts, use real STATS19 data, and show predictions or saved evaluation results. They do not retrain models.

## Run the model scripts

From the project root, use the existing virtual environment:

```bash
.venv/bin/python SheRoute_ML_Models/01_random_forest.py
.venv/bin/python SheRoute_ML_Models/02_kmeans.py
.venv/bin/python SheRoute_ML_Models/03_isolation_forest.py
.venv/bin/python SheRoute_ML_Models/04_model_comparison.py
```

Visuals generated from the saved model and results:

```bash
.venv/bin/python SheRoute_ML_Models/random_forest_tree.py
.venv/bin/python SheRoute_ML_Models/random_forest_recall.py
```

The scripts require the saved project files `models/severity_classifier.joblib`, `models/leeds_kmeans.joblib`, `models/isolation_forest.joblib`, `data/processed/collision_explorer.parquet`, `data/processed/ml_results.json`, and `SheRoute_ML_Models/results/real_model_inputs.json`. If something is missing, a script stops with an error; it will not train a replacement.

## What the artifact files contain

- `severity_classifier.joblib` is a dictionary containing a fitted preprocessing encoder and a `RandomForestClassifier` under `random_forest`.
- `leeds_kmeans.joblib` is the fitted `KMeans` estimator itself. It expects two columns: British National Grid easting and northing in metres (EPSG:27700).
- `isolation_forest.joblib` is a dictionary containing the fitted encoder and an `IsolationForest` under `model`.

The Random Forest and Isolation Forest scripts use complete feature rows selected from the existing cleaned STATS19 data and stored in `results/real_model_inputs.json`. The severity target is excluded from the Random Forest input. The Isolation Forest examples were checked against the saved full-feature anomaly flags. The scripts reuse the artifact's fitted encoder and do not fit or retrain anything. K-Means uses real Leeds collision coordinates from the compact explorer, projected to British National Grid metres before prediction.

## Actual saved experiment results

- Random Forest: macro-F1 **0.3962**, balanced accuracy **0.4841** on the 2025 holdout. Fatal precision is **0.0620**, so the model is weak for fatal cases.
- K-Means: **13 clusters**, selected from k=4…20 by the highest saved silhouette score, **0.3951**, across **5,903 Leeds collisions** from 2021–2024.
- Isolation Forest: **5,138 of 513,748 records** flagged. `contamination=0.01` is the configured flag proportion, not accuracy.

These are different tasks and their results are not one shared accuracy score. STATS19 records police-reported injury road collisions. It does not record harassment or predict personal safety. Leeds clusters are historical collision groupings, not danger zones.

The presentation-only training references are in `trained_models/`. They show the fitting step with explanatory placeholder variable names and are not used by the inference scripts. The actual saved models are in the project-level `models/` folder.

More explanations are in [MODEL_EXPLANATIONS.md](MODEL_EXPLANATIONS.md), and viva practice is in [VIVA_QUESTIONS.md](VIVA_QUESTIONS.md).
