"""Make a plain-language chart of Random Forest recall from saved 2025 metrics."""

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

# Read the saved real evaluation output copied into this folder.
PACKAGE_DIR = Path(__file__).resolve().parent
RESULTS = json.loads((PACKAGE_DIR / "results" / "model_metrics.json").read_text(encoding="utf-8"))


def main() -> None:
    score = RESULTS["classifier"]["selected_model"]
    labels = [entry["label"] for entry in score["per_class"]]
    recalls = np.array([entry["recall"] for entry in score["per_class"]])
    support = [entry["support"] for entry in score["per_class"]]
    # The confusion-matrix diagonal counts correct predictions for each actual class.
    correct = np.diag(np.asarray(score["confusion_matrix"]))

    # Recall is a simple question: of the real cases in a class, what share did the model find?
    fig, ax = plt.subplots(figsize=(9, 5.6))
    colors = ["#8E315D", "#BC668A", "#E1A9BF"]
    bars = ax.bar(labels, recalls * 100, color=colors, width=0.62)
    ax.set_ylim(0, 100)
    ax.set_ylabel("Share of cases correctly found (%)")
    ax.set_title("How often the Random Forest found each severity")
    ax.text(0.01, 0.96, "2025 holdout · correct predictions divided by actual cases",
            transform=ax.transAxes, va="top", color="#5A4653")
    ax.grid(axis="y", alpha=0.2)
    ax.set_axisbelow(True)
    for bar, value, found, total in zip(bars, recalls, correct, support, strict=True):
        ax.annotate(f"{value:.1%}\n{found:,} of {total:,}",
                    (bar.get_x() + bar.get_width() / 2, bar.get_height()),
                    xytext=(0, 7), textcoords="offset points", ha="center", va="bottom", fontweight="bold")
    fig.tight_layout()
    output = PACKAGE_DIR / "results" / "random_forest_recall.png"
    fig.savefig(output, dpi=170)
    plt.close(fig)
    print(f"Saved chart from the existing evaluation results: {output.relative_to(PACKAGE_DIR)}")
    print("Recall means: of the cases actually in a severity class, how many the model found.")


if __name__ == "__main__":
    main()
