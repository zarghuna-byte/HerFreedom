"""Show SheRoute's actual saved results and explain why the scores differ."""

from pathlib import Path
import json

PROJECT = Path(__file__).resolve().parents[1]
# Read the saved experiment output; this script never scores or trains a model.
results = json.loads((PROJECT / "data" / "processed" / "ml_results.json").read_text(encoding="utf-8"))
# Pull the measured result blocks for the three different ML tasks.
classifier = results["classifier"]
forest = classifier["models"]["random_forest"]
hotspots = results["hotspots"]
anomalies = results["anomalies"]
silhouette = next(
    item["silhouette"] for item in hotspots["choice"]["scores"]
    if item["groups"] == hotspots["choice"]["chosen"]
)

# Print one row per algorithm and keep each metric beside its own task.
print("MODEL COMPARISON · ACTUAL SAVED RESULTS")
print(f"{'Model':<20} {'Learning type':<16} {'Main purpose':<38} Actual result")
print("-" * 112)
print(f"{'Random Forest':<20} {'Supervised':<16} {'Collision severity classification':<38} "
      f"Macro-F1: {forest['macro_f1']:.4f}")
print(f"{'K-Means':<20} {'Unsupervised':<16} {'Group Leeds collision locations':<38} "
      f"{hotspots['choice']['chosen']} clusters; silhouette: {silhouette:.4f}")
print(f"{'Isolation Forest':<20} {'Unsupervised':<16} {'Identify unusual collision records':<38} "
      f"{anomalies['flagged']:,} flagged; {anomalies['contamination']:.0%} configured contamination")
print("\nThese results answer different questions: macro-F1 evaluates severity labels, silhouette measures "
      "cluster separation, and Isolation Forest has no labelled accuracy score.")
print("The collision models describe road-safety records. They do not predict harassment or personal safety.")
