"""Use SheRoute's saved Isolation Forest on real, fully processed records."""

from pathlib import Path
import json
import sys

import joblib
import pandas as pd

# Anomaly detection searches for records that differ from common patterns.
# Add the project root so joblib can restore the saved preprocessing class.
PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))

# This saved artifact is a wrapper containing a fitted encoder and the estimator.
saved = joblib.load(PROJECT / "models" / "isolation_forest.joblib")
encoder = saved["encoder"]
isolation_forest = saved["model"]

# These complete feature rows came from the existing cleaned STATS19 pipeline.
# They contain no collision ID or severity label and were checked against saved flags.
examples_path = PROJECT / "SheRoute_ML_Models" / "results" / "real_model_inputs.json"
examples = json.loads(examples_path.read_text(encoding="utf-8"))
records = examples["isolation_forest"]["examples"]
feature_rows = pd.DataFrame([record["features"] for record in records])

# Transform with the original fitted encoder, then get sklearn's actual predictions.
encoded_records = encoder.transform(feature_rows)
predictions = isolation_forest.predict(encoded_records)
saved_predictions = [int(record["prediction"]) for record in records]

# Fail visibly if the example records no longer match the saved model outputs.
if [int(value) for value in predictions] != saved_predictions:
    raise SystemExit("Example predictions do not match the verified saved outputs.")

results = json.loads((PROJECT / "data" / "processed" / "ml_results.json").read_text(encoding="utf-8"))
experiment = results["anomalies"]

print("ISOLATION FOREST · UNUSUAL COLLISION RECORDS")
print("Learning type: unsupervised anomaly detection")
print(f"Saved experiment flagged {experiment['flagged']:,} of {experiment['records']:,} records.")
print(f"contamination={experiment['contamination']:.2f} is a configured flagging proportion, not accuracy.")
print("Predictions on four real 2024 cleaned records:")
for index, (record, prediction) in enumerate(zip(records, predictions, strict=True), start=1):
    values = record["features"]
    meaning = "anomaly" if prediction == -1 else "normal"
    print(f"  Record {index}: month={values.get('month')}, day_of_week={values.get('day_of_week')}, "
          f"vehicles={values.get('number_of_vehicles')}, speed_limit={values.get('speed_limit')} "
          f"→ {int(prediction)} ({meaning})")
print("In scikit-learn, 1 means the record looks typical; -1 means it was flagged as unusual.")
print("An unusual collision record is not necessarily dangerous and does not predict a future collision.")
