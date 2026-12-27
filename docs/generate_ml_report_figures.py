"""Regenerate figures for the ML experiment report from saved real evaluation outputs.

Run after `make ml`: `.venv/bin/python docs/generate_ml_report_figures.py`.
"""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RESULTS = json.loads((ROOT / "data/processed/ml_results.json").read_text())
OUT = ROOT / "docs/figures"
OUT.mkdir(parents=True, exist_ok=True)
plt.rcParams.update({"figure.dpi": 150, "font.size": 10, "axes.titleweight": "bold"})

c = RESULTS["classifier"]
rf = c["models"]["random_forest"]
labels = [x["label"] for x in rf["per_class"]]
cm = np.asarray(rf["confusion_matrix"])
fig, ax = plt.subplots(figsize=(6.3, 5.1))
ax.imshow(cm, cmap="Purples")
ax.set(xticks=range(3), yticks=range(3), xticklabels=labels, yticklabels=labels,
       xlabel="Predicted severity", ylabel="Recorded severity", title="Random Forest · 2025 temporal holdout")
for i in range(3):
    for j in range(3): ax.text(j, i, f"{cm[i,j]:,}", ha="center", va="center", color="white" if cm[i,j] > cm.max()*.55 else "black")
fig.tight_layout(); fig.savefig(OUT / "random_forest_confusion.png"); plt.close(fig)

fig, ax = plt.subplots(figsize=(7.4, 4.2))
models = [c["models"][k] for k in ("random_forest", "logistic_regression", "majority_class")]
x = np.arange(3); w = .35
ax.bar(x-w/2, [m["macro_f1"] for m in models], w, label="Macro-F1", color="#b51e68")
ax.bar(x+w/2, [m["balanced_accuracy"] for m in models], w, label="Balanced accuracy", color="#62385c")
ax.set(xticks=x, xticklabels=["Random Forest", "Logistic regression", "Most frequent"], ylim=(0, .65), ylabel="Score", title="2025 holdout comparison")
ax.legend(frameon=False); fig.tight_layout(); fig.savefig(OUT / "model_comparison.png"); plt.close(fig)

fig, ax = plt.subplots(figsize=(7.4, 4.2))
imp = c["importance"]["features"][:10][::-1]
ax.barh([x["label"] for x in imp], [x["mean"] for x in imp], color="#b51e68")
ax.set(xlabel="Decrease in macro-F1 after permutation", title=f"Permutation importance · {c['importance']['sample_size']:,} test records")
fig.tight_layout(); fig.savefig(OUT / "permutation_importance.png"); plt.close(fig)

h = RESULTS["hotspots"]
fig, ax = plt.subplots(figsize=(7.4, 4.2))
ax.plot([x["groups"] for x in h["choice"]["scores"]], [x["silhouette"] for x in h["choice"]["scores"]], marker="o", color="#b51e68")
ax.axvline(h["choice"]["chosen"], color="#62385c", linestyle="--", label=f"Selected k={h['choice']['chosen']}")
ax.set(xlabel="Number of clusters (k)", ylabel="Silhouette score", title="Leeds K-Means selection · 2021–2024", xticks=range(4,21)); ax.legend(frameon=False)
fig.tight_layout(); fig.savefig(OUT / "kmeans_selection.png"); plt.close(fig)

fig, ax = plt.subplots(figsize=(7.4, 4.2))
groups = h["groups"]
ax.bar([str(g["number"]) for g in groups], [g["collisions"] for g in groups], color="#b51e68")
ax.set(xlabel="Cluster number (ordered by count)", ylabel="Training-period collisions", title="Leeds cluster sizes · 2021–2024")
fig.tight_layout(); fig.savefig(OUT / "kmeans_cluster_sizes.png"); plt.close(fig)
print(f"Wrote figures to {OUT}")
