"""Assign real later Leeds collision locations to the saved K-Means clusters."""

from pathlib import Path
import json

import joblib
import numpy as np
import pandas as pd
from pyproj import Transformer

PROJECT = Path(__file__).resolve().parents[1]

# K-Means is unsupervised: it groups locations without receiving severity labels.
# This file is the fitted KMeans estimator itself, with 13 cluster centres.
artifact_path = PROJECT / "models" / "leeds_kmeans.joblib"
if not artifact_path.exists():
    raise SystemExit(f"Missing trained model artifact: {artifact_path}")
kmeans = joblib.load(artifact_path)

# Read actual Leeds collision coordinates that were not used to fit these groups (2025).
explorer = pd.read_parquet(PROJECT / "data" / "processed" / "collision_explorer.parquet")
leeds_examples = explorer.loc[
    explorer["local_authority_ons_district"].eq("E08000035") & explorer["collision_year"].eq(2025)
].head(5).copy()
if leeds_examples.empty:
    raise SystemExit("No saved 2025 Leeds collision coordinates are available.")

# The fitted K-Means model used British National Grid easting/northing in metres (EPSG:27700).
# Convert the explorer's real latitude/longitude into that same coordinate system before predict().
to_bng = Transformer.from_crs("EPSG:4326", "EPSG:27700", always_xy=True)
easting, northing = to_bng.transform(leeds_examples["longitude"].to_numpy(), leeds_examples["latitude"].to_numpy())
coordinates_metres = np.column_stack([easting, northing])
cluster_numbers = kmeans.predict(coordinates_metres)

results = json.loads((PROJECT / "data" / "processed" / "ml_results.json").read_text(encoding="utf-8"))
hotspots = results["hotspots"]
silhouette = next(
    item["silhouette"] for item in hotspots["choice"]["scores"]
    if item["groups"] == hotspots["choice"]["chosen"]
)

print("K-MEANS · LEEDS COLLISION LOCATIONS")
print("Unsupervised learning groups points without a target answer such as collision severity.")
print(f"The saved model has {kmeans.n_clusters} centres. The experiment selected 13 because it had the best "
      f"silhouette in the tested range k=4…20 ({silhouette:.4f}).")
print("These 2025 locations are actual Leeds collision rows; coordinates were converted to EPSG:27700 metres.")
print("K-Means cluster numbers below are the estimator's zero-based labels (0–12).")
for index, (row, e, n, cluster) in enumerate(
    zip(leeds_examples.itertuples(), easting, northing, cluster_numbers, strict=True), start=1
):
    print(f"  Example {index}: lat {row.latitude:.5f}, lon {row.longitude:.5f}; "
          f"easting {e:.0f} m, northing {n:.0f} m → cluster {int(cluster)}")
print("A cluster is a historical grouping of collision locations. It is not a danger zone or a personal-safety rating.")
