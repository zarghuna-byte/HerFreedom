"""Draw shallow nodes from tree 1 of the existing fitted Random Forest artifact."""

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from pathlib import Path
import sys
import joblib
from sklearn.tree import plot_tree

PACKAGE_DIR = Path(__file__).resolve().parent
PROJECT = PACKAGE_DIR.parent
# Add the project root because the saved encoder class lives in backend.ml.train_classifier.
sys.path.insert(0, str(PROJECT))  # joblib needs the project's Encoder class to restore this saved artifact.


def main() -> None:
    artifact_path = PROJECT / "models" / "severity_classifier.joblib"
    if not artifact_path.exists():
        raise SystemExit(f"Missing trained model artifact: {artifact_path}")
    saved = joblib.load(artifact_path)  # load the existing artifact; no fitting happens here
    encoder = saved["encoder"]
    forest = saved["random_forest"]
    tree = forest.estimators_[0]  # show tree zero from the real forest, not a newly trained tree

    feature_names = [*encoder.numbers, *encoder.blank_numbers]
    feature_names.extend(encoder.one_hot.get_feature_names_out(encoder.categories).tolist())
    fig, ax = plt.subplots(figsize=(24, 13))
    # Limit the drawing to four visible levels because this individual tree has many nodes.
    plot_tree(
        tree,
        max_depth=3,
        feature_names=feature_names,
        class_names=["Fatal", "Serious", "Slight"],
        filled=True,
        rounded=True,
        proportion=True,
        impurity=True,
        fontsize=7,
        ax=ax,
    )
    ax.set_title(f"Existing Random Forest · tree 1 · first 4 levels of {tree.tree_.node_count:,} nodes")
    fig.tight_layout()
    output = PACKAGE_DIR / "results" / "random_forest_tree.png"
    fig.savefig(output, dpi=150)
    plt.close(fig)
    print(f"Saved nodes from the fitted model to {output.relative_to(PACKAGE_DIR)}.")
    print("The diagram is truncated to four visible levels so the actual split nodes are readable.")


if __name__ == "__main__":
    main()
