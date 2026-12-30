"""Use SheRoute's saved Random Forest to classify one real collision context."""

from pathlib import Path
import json
import sys

import joblib
import pandas as pd

# Supervised learning means training used examples with known answers (severity labels).
# Add the repository root so joblib can import the saved project's Encoder class.
PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))

# This file stores a wrapper dictionary, not just an estimator.
saved = joblib.load(PROJECT / "models" / "severity_classifier.joblib")
encoder = saved["encoder"]
forest = saved["random_forest"]

# This saved example is a complete cleaned 2024 feature row. Its target is omitted.
examples_path = PROJECT / "SheRoute_ML_Models" / "results" / "real_model_inputs.json"
examples = json.loads(examples_path.read_text(encoding="utf-8"))
sample = examples["random_forest"]
features = sample["features"]

# Reuse the exact fitted preprocessing encoder, then ask the saved forest to predict.
model_input = pd.DataFrame([features])
encoded_input = encoder.transform(model_input)
predicted_code = int(forest.predict(encoded_input)[0])
probabilities = forest.predict_proba(encoded_input)[0]
labels = {1: "Fatal", 2: "Serious", 3: "Slight"}

print("RANDOM FOREST · COLLISION SEVERITY")
print("Learning type: supervised classification")
print(f"Real cleaned STATS19 context year: {sample['year']}")
print("Input features (the recorded severity target is not included):")
for name, value in features.items():
    print(f"  {name}: {value}")
print(f"Predicted recorded collision severity: {labels[predicted_code]}")
print("Class probabilities:")
for code, probability in zip(forest.classes_, probabilities, strict=True):
    print(f"  {labels[int(code)]}: {probability:.1%}")

# These values come from the saved evaluation output, not this one example.
results = json.loads((PROJECT / "data" / "processed" / "ml_results.json").read_text(encoding="utf-8"))
forest_result = results["classifier"]["models"]["random_forest"]
logistic_result = results["classifier"]["models"]["logistic_regression"]
print(f"Saved 2025 holdout macro-F1: {forest_result['macro_f1']:.4f}")
print(f"Saved 2025 holdout balanced accuracy: {forest_result['balanced_accuracy']:.4f}")
print(f"Saved Logistic Regression macro-F1: {logistic_result['macro_f1']:.4f}")
print("Why Random Forest was retained: its saved macro-F1 beat Logistic Regression, "
      "though Logistic Regression had slightly higher balanced accuracy.")
print("A forest combines decision trees and can model nonlinear feature combinations.")
print("This predicts a recorded road-collision severity category; it does not predict harassment or personal safety.")
