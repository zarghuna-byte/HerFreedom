"""Presentation reference: the Random Forest fitting step used in SheRoute.

Do not run this fragment for the presentation. The real saved model is at
../../models/severity_classifier.joblib and was produced by backend/ml/evaluate.py.
"""

from sklearn.ensemble import RandomForestClassifier

# X_train_encoded is produced by SheRoute's fitted preprocessing encoder.
# y_train_severity holds labels 1=fatal, 2=serious, 3=slight.
random_forest = RandomForestClassifier(
    n_estimators=100,
    max_features=0.3,
    min_samples_leaf=20,
    class_weight="balanced_subsample",
    random_state=42,
    n_jobs=4,
)
random_forest.fit(X_train_encoded, y_train_severity)  # the training call
